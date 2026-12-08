import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import * as OTPAuth from "otpauth";
import {
  SessionModel,
  UserModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import { API_ROUTES } from "@xzy/api-contracts";
import type { EmailJobPayload } from "@xzy/queues";
import { createApp } from "../app.js";
import { createMemoryRateLimitStore } from "../middleware/rate-limit.js";
import { decryptSecret, hashPassword, sha256Hex } from "../utils/crypto.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_phase2_test?replicaSet=rs0";
const TEST_MFA_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function extractCookies(setCookieHeader: string[] | string | undefined): Record<string, string> {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  const map: Record<string, string> = {};
  for (const item of list) {
    const [pair] = item.split(";");
    if (!pair) continue;
    const eqIdx = pair.indexOf("=");
    if (eqIdx === -1) continue;
    const name = pair.slice(0, eqIdx).trim();
    const val = decodeURIComponent(pair.slice(eqIdx + 1).trim());
    map[name] = val;
  }
  return map;
}

function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("; ");
}

describe("Phase 2 Authentication, Sessions & Admin MFA", () => {
  const enqueuedEmails: EmailJobPayload[] = [];
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    await connectDatabase(TEST_MONGO_URI);
  });

  afterAll(async () => {
    await UserModel.deleteMany({});
    await SessionModel.deleteMany({});
    await disconnectDatabase();
  });

  beforeEach(async () => {
    enqueuedEmails.length = 0;
    await UserModel.deleteMany({});
    await SessionModel.deleteMany({});

    app = createApp({
      environment: "test",
      webBaseUrl: "http://localhost:5173",
      allowedOrigins: ["http://localhost:5173"],
      sessionTtlHours: 24,
      cookieConfig: { domain: "", secure: false, sameSite: "lax" },
      argon2: { memoryCost: 16384, timeCost: 2, parallelism: 1 },
      mfaEncryptionKey: TEST_MFA_KEY,
      rateLimitStore: createMemoryRateLimitStore(),
      enqueueEmail: async (payload) => {
        enqueuedEmails.push(payload);
      },
      healthDeps: {
        checkDb: async () => true,
        checkRedis: async () => true
      }
    });
  });

  it("registers user, normalizes email, rejects duplicates, and prevents admin mass assignment", async () => {
    const res = await request(app).post(API_ROUTES.auth.register).send({
      name: "Alice Writer",
      email: "  Alice@Example.COM ",
      password: "SuperSecurePassword123!",
      confirmPassword: "SuperSecurePassword123!",
      acceptTerms: true,
      role: "admin" // Attempted mass assignment
    });

    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toBe("alice@example.com");
    expect(res.body.data.user.role).toBe("user");
    expect(res.body.data.user.emailVerified).toBe(false);
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(enqueuedEmails).toHaveLength(1);
    expect(enqueuedEmails[0]?.type).toBe("verification");

    const dup = await request(app).post(API_ROUTES.auth.register).send({
      name: "Alice 2",
      email: "alice@example.com",
      password: "SuperSecurePassword123!",
      confirmPassword: "SuperSecurePassword123!",
      acceptTerms: true
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("EMAIL_EXISTS");
  });

  it("verifies email once, rejects reused and expired verification tokens", async () => {
    await request(app).post(API_ROUTES.auth.register).send({
      name: "Bob",
      email: "bob@example.com",
      password: "SuperSecurePassword123!",
      confirmPassword: "SuperSecurePassword123!",
      acceptTerms: true
    });

    const verifyUrl = enqueuedEmails[0]!.actionUrl!;
    const token = new URL(verifyUrl).searchParams.get("token")!;

    const ok = await request(app).post(API_ROUTES.auth.verifyEmail).send({ token });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.emailVerified).toBe(true);

    // Reuse attempt
    const reuse = await request(app).post(API_ROUTES.auth.verifyEmail).send({ token });
    expect(reuse.status).toBe(400);
    expect(reuse.body.error.code).toBe("INVALID_OR_EXPIRED_TOKEN");

    // Expired token test
    await UserModel.updateOne(
      { emailNormalized: "bob@example.com" },
      {
        $set: {
          emailVerificationTokenHash: sha256Hex("expired-token-1234567890"),
          emailVerificationExpiresAt: new Date(Date.now() - 60_000)
        }
      }
    );
    const expired = await request(app)
      .post(API_ROUTES.auth.verifyEmail)
      .send({ token: "expired-token-1234567890" });
    expect(expired.status).toBe(400);
  });

  it("handles login, invalid password, unverified login, sessions, CSRF, origin, logout, and logout-all", async () => {
    await request(app).post(API_ROUTES.auth.register).send({
      name: "Carol",
      email: "carol@example.com",
      password: "SuperSecurePassword123!",
      confirmPassword: "SuperSecurePassword123!",
      acceptTerms: true
    });

    // Wrong password
    const badLogin = await request(app).post(API_ROUTES.auth.login).send({
      email: "carol@example.com",
      password: "WrongPassword123!"
    });
    expect(badLogin.status).toBe(401);

    // Unverified login succeeds with emailVerified=false
    const login1 = await request(app).post(API_ROUTES.auth.login).send({
      email: "carol@example.com",
      password: "SuperSecurePassword123!"
    });
    expect(login1.status).toBe(200);
    expect(login1.body.data.user.emailVerified).toBe(false);
    expect(login1.body.data.token).toBeUndefined();

    const cookies1 = extractCookies(login1.headers["set-cookie"]);
    expect(cookies1.xzy_session).toBeTruthy();
    expect(cookies1.xzy_csrf).toBeTruthy();

    // Disallowed origin rejected
    const badOrigin = await request(app)
      .post(API_ROUTES.auth.logout)
      .set("Origin", "https://evil.example")
      .set("Cookie", cookieHeader(cookies1))
      .set("X-CSRF-Token", cookies1.xzy_csrf!);
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.error.code).toBe("ORIGIN_NOT_ALLOWED");

    // Missing CSRF token rejected
    const noCsrf = await request(app)
      .post(API_ROUTES.auth.logout)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies1));
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe("CSRF_INVALID");

    // Second login creates second session
    const login2 = await request(app).post(API_ROUTES.auth.login).send({
      email: "carol@example.com",
      password: "SuperSecurePassword123!"
    });
    const cookies2 = extractCookies(login2.headers["set-cookie"]);

    const sessionsRes = await request(app)
      .get(API_ROUTES.auth.sessions)
      .set("Cookie", cookieHeader(cookies1));
    expect(sessionsRes.status).toBe(200);
    expect(sessionsRes.body.data.sessions).toHaveLength(2);

    // Revoke session 2 from session 1
    const otherSession = sessionsRes.body.data.sessions.find((s: { isCurrent: boolean }) => !s.isCurrent);
    const revokeRes = await request(app)
      .delete(API_ROUTES.auth.sessionById(otherSession.id))
      .set("Cookie", cookieHeader(cookies1))
      .set("X-CSRF-Token", cookies1.xzy_csrf!);
    expect(revokeRes.status).toBe(200);

    // Revoked session 2 returns 401
    const me2 = await request(app)
      .get(API_ROUTES.auth.me)
      .set("Cookie", cookieHeader(cookies2));
    expect(me2.status).toBe(401);

    // Logout-all revokes remaining session 1
    const logoutAll = await request(app)
      .post(API_ROUTES.auth.logoutAll)
      .set("Cookie", cookieHeader(cookies1))
      .set("X-CSRF-Token", cookies1.xzy_csrf!);
    expect(logoutAll.status).toBe(200);

    const me1After = await request(app)
      .get(API_ROUTES.auth.me)
      .set("Cookie", cookieHeader(cookies1));
    expect(me1After.status).toBe(401);
  });

  it("enforces session expiration, password reset single-use, and password change session rotation", async () => {
    await request(app).post(API_ROUTES.auth.register).send({
      name: "Dave",
      email: "dave@example.com",
      password: "InitialPassword123!",
      confirmPassword: "InitialPassword123!",
      acceptTerms: true
    });

    // Forgot password for unknown email still returns 200
    const unknownForgot = await request(app)
      .post(API_ROUTES.auth.forgotPassword)
      .send({ email: "nobody@example.com" });
    expect(unknownForgot.status).toBe(200);

    // Forgot password for Dave
    const forgot = await request(app)
      .post(API_ROUTES.auth.forgotPassword)
      .send({ email: "dave@example.com" });
    expect(forgot.status).toBe(200);
    const resetEmail = enqueuedEmails.find((e) => e.type === "password_reset")!;
    const resetToken = new URL(resetEmail.actionUrl!).searchParams.get("token")!;

    const resetOk = await request(app).post(API_ROUTES.auth.resetPassword).send({
      token: resetToken,
      newPassword: "ResetPassword456!",
      confirmPassword: "ResetPassword456!"
    });
    expect(resetOk.status).toBe(200);

    // Reset token reuse rejected
    const resetReuse = await request(app).post(API_ROUTES.auth.resetPassword).send({
      token: resetToken,
      newPassword: "ResetPassword789!",
      confirmPassword: "ResetPassword789!"
    });
    expect(resetReuse.status).toBe(400);

    // Login with new password & change password
    const login = await request(app).post(API_ROUTES.auth.login).send({
      email: "dave@example.com",
      password: "ResetPassword456!"
    });
    const cookies = extractCookies(login.headers["set-cookie"]);

    const chpw = await request(app)
      .post(API_ROUTES.auth.changePassword)
      .set("Cookie", cookieHeader(cookies))
      .set("X-CSRF-Token", cookies.xzy_csrf!)
      .send({
        currentPassword: "ResetPassword456!",
        newPassword: "ChangedPassword789!",
        confirmPassword: "ChangedPassword789!"
      });
    expect(chpw.status).toBe(200);
    const rotatedCookies = extractCookies(chpw.headers["set-cookie"]);
    expect(rotatedCookies.xzy_session).not.toBe(cookies.xzy_session);

    // Old session token is invalidated after rotation
    const oldMe = await request(app)
      .get(API_ROUTES.auth.me)
      .set("Cookie", cookieHeader(cookies));
    expect(oldMe.status).toBe(401);

    // Manually expire rotated session and confirm 401
    await SessionModel.updateOne(
      { tokenHash: sha256Hex(rotatedCookies.xzy_session!) },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );
    const expiredMe = await request(app)
      .get(API_ROUTES.auth.me)
      .set("Cookie", cookieHeader(rotatedCookies));
    expect(expiredMe.status).toBe(401);
  });

  it("enforces login rate limiting", async () => {
    for (let i = 0; i < 10; i++) {
      const r = await request(app).post(API_ROUTES.auth.login).send({
        email: "ratelimit@example.com",
        password: "WrongPassword123!"
      });
      expect(r.status).toBe(401);
    }
    const blocked = await request(app).post(API_ROUTES.auth.login).send({
      email: "ratelimit@example.com",
      password: "WrongPassword123!"
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
  });

  it("enforces admin role, mandatory TOTP MFA enrollment/verification, and single-use recovery codes", async () => {
    // Ordinary user blocked from /admin/ping
    await request(app).post(API_ROUTES.auth.register).send({
      name: "Normal User",
      email: "normal@example.com",
      password: "UserPassword123!",
      confirmPassword: "UserPassword123!",
      acceptTerms: true
    });
    const userLogin = await request(app).post(API_ROUTES.auth.login).send({
      email: "normal@example.com",
      password: "UserPassword123!"
    });
    const userCookies = extractCookies(userLogin.headers["set-cookie"]);
    const userAdminPing = await request(app)
      .get(API_ROUTES.admin.ping)
      .set("Cookie", cookieHeader(userCookies));
    expect(userAdminPing.status).toBe(403);
    expect(userAdminPing.body.error.code).toBe("FORBIDDEN");

    // Seed bootstrapped admin
    const adminPasswordHash = await hashPassword("AdminPassword123!", {
      memoryCost: 16384,
      timeCost: 2,
      parallelism: 1
    });
    await UserModel.create({
      name: "Admin",
      email: "admin@example.com",
      emailNormalized: "admin@example.com",
      passwordHash: adminPasswordHash,
      role: "admin",
      status: "active",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date()
    });

    const adminLogin = await request(app).post(API_ROUTES.auth.login).send({
      email: "admin@example.com",
      password: "AdminPassword123!"
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.data.mfaRequired).toBe(true);
    expect(adminLogin.body.data.mfaEnrollmentRequired).toBe(true);
    const adminCookies = extractCookies(adminLogin.headers["set-cookie"]);

    // Admin blocked from /admin/ping before MFA
    const preMfaPing = await request(app)
      .get(API_ROUTES.admin.ping)
      .set("Cookie", cookieHeader(adminCookies));
    expect(preMfaPing.status).toBe(403);
    expect(preMfaPing.body.error.code).toBe("MFA_REQUIRED");

    // Enroll MFA
    const enrollRes = await request(app)
      .post(API_ROUTES.auth.mfaEnroll)
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!);
    expect(enrollRes.status).toBe(200);
    expect(enrollRes.body.data.otpauthUri).toContain("otpauth://totp/");

    const adminDoc = await UserModel.findOne({ emailNormalized: "admin@example.com" }).select(
      "+mfa.secretEncrypted"
    );
    const base32 = decryptSecret(adminDoc!.mfa.secretEncrypted!, TEST_MFA_KEY);
    const totp = new OTPAuth.TOTP({
      issuer: "xzy.ai",
      label: "admin@example.com",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(base32)
    });

    const verifyEnroll = await request(app)
      .post(API_ROUTES.auth.mfaVerifyEnrollment)
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({ code: totp.generate() });
    expect(verifyEnroll.status).toBe(200);
    const recoveryCodes: string[] = verifyEnroll.body.data.recoveryCodes;
    expect(recoveryCodes).toHaveLength(8);
    const mfaCookies = extractCookies(verifyEnroll.headers["set-cookie"]);

    // Now /admin/ping succeeds
    const postMfaPing = await request(app)
      .get(API_ROUTES.admin.ping)
      .set("Cookie", cookieHeader(mfaCookies));
    expect(postMfaPing.status).toBe(200);
    expect(postMfaPing.body.data.adminMfaVerified).toBe(true);

    // Fresh login + recovery code single use
    const adminLogin2 = await request(app).post(API_ROUTES.auth.login).send({
      email: "admin@example.com",
      password: "AdminPassword123!"
    });
    const adminCookies2 = extractCookies(adminLogin2.headers["set-cookie"]);

    const recOk = await request(app)
      .post(API_ROUTES.auth.mfaRecovery)
      .set("Cookie", cookieHeader(adminCookies2))
      .set("X-CSRF-Token", adminCookies2.xzy_csrf!)
      .send({ recoveryCode: recoveryCodes[0] });
    expect(recOk.status).toBe(200);

    // Reuse same recovery code fails
    const adminLogin3 = await request(app).post(API_ROUTES.auth.login).send({
      email: "admin@example.com",
      password: "AdminPassword123!"
    });
    const adminCookies3 = extractCookies(adminLogin3.headers["set-cookie"]);
    const recReuse = await request(app)
      .post(API_ROUTES.auth.mfaRecovery)
      .set("Cookie", cookieHeader(adminCookies3))
      .set("X-CSRF-Token", adminCookies3.xzy_csrf!)
      .send({ recoveryCode: recoveryCodes[0] });
    expect(recReuse.status).toBe(401);
  });
});
