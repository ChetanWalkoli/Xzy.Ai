import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import * as OTPAuth from "otpauth";
import {
  AuditLogModel,
  CreditGrantModel,
  CreditLedgerModel,
  CreditReservationModel,
  CreditWalletModel,
  HumanizationJobModel,
  HumanizationResultModel,
  PaymentModel,
  PlanModel,
  SessionModel,
  Types,
  UserModel,
  UserPlanModel,
  WebhookEventModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import { API_ROUTES } from "@xzy/api-contracts";
import { createApp } from "../app.js";
import { createMemoryRateLimitStore } from "../middleware/rate-limit.js";
import { seedDefaultPlans } from "../scripts/seed-plans.js";
import { decryptSecret, hashPassword } from "../utils/crypto.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_phase7_test?replicaSet=rs0";
const TEST_MFA_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function extractCookies(setCookieHeader: string[] | string | undefined): Record<string, string> {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  const map: Record<string, string> = {};
  for (const item of list) {
    const [pair] = item.split(";");
    if (!pair) continue;
    const eqIdx = pair.indexOf("=");
    if (eqIdx === -1) continue;
    map[pair.slice(0, eqIdx).trim()] = decodeURIComponent(pair.slice(eqIdx + 1).trim());
  }
  return map;
}

function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("; ");
}

async function createVerifiedAdminSession(app: ReturnType<typeof createApp>, email: string) {
  const passwordHash = await hashPassword("AdminPass12345!", {
    memoryCost: 16384,
    timeCost: 2,
    parallelism: 1
  });
  await UserModel.create({
    name: "Phase7 Admin",
    email,
    emailNormalized: email.toLowerCase(),
    passwordHash,
    role: "admin",
    status: "active",
    emailVerifiedAt: new Date(),
    acceptedTermsAt: new Date()
  });

  const loginRes = await request(app).post(API_ROUTES.auth.login).send({
    email,
    password: "AdminPass12345!"
  });
  const preMfaCookies = extractCookies(loginRes.headers["set-cookie"]);

  await request(app)
    .post(API_ROUTES.auth.mfaEnroll)
    .set("Cookie", cookieHeader(preMfaCookies))
    .set("X-CSRF-Token", preMfaCookies.xzy_csrf!);

  const adminDoc = await UserModel.findOne({ emailNormalized: email.toLowerCase() }).select(
    "+mfa.secretEncrypted"
  );
  const base32 = decryptSecret(adminDoc!.mfa.secretEncrypted!, TEST_MFA_KEY);
  const totp = new OTPAuth.TOTP({
    issuer: "xzy.ai",
    label: email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(base32)
  });

  const mfaRes = await request(app)
    .post(API_ROUTES.auth.mfaVerifyEnrollment)
    .set("Cookie", cookieHeader(preMfaCookies))
    .set("X-CSRF-Token", preMfaCookies.xzy_csrf!)
    .send({ code: totp.generate() });

  return {
    preMfaCookies,
    adminCookies: extractCookies(mfaRes.headers["set-cookie"]),
    adminId: adminDoc!._id.toString()
  };
}

describe("Phase 7 Admin Dashboard & Analytics API (Real MongoDB rs0)", () => {
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    await connectDatabase(TEST_MONGO_URI);
  });

  afterAll(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditGrantModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      CreditReservationModel.deleteMany({}),
      HumanizationJobModel.deleteMany({}),
      HumanizationResultModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      WebhookEventModel.deleteMany({}),
      AuditLogModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditGrantModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      CreditReservationModel.deleteMany({}),
      HumanizationJobModel.deleteMany({}),
      HumanizationResultModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      WebhookEventModel.deleteMany({}),
      AuditLogModel.deleteMany({})
    ]);

    app = createApp({
      environment: "test",
      webBaseUrl: "http://localhost:5173",
      allowedOrigins: ["http://localhost:5173"],
      sessionTtlHours: 24,
      argon2: { memoryCost: 16384, timeCost: 2, parallelism: 1 },
      mfaEncryptionKey: TEST_MFA_KEY,
      cookieConfig: { domain: "", secure: false, sameSite: "lax" },
      rateLimitStore: createMemoryRateLimitStore(),
      enqueueEmail: async () => {},
      enqueueHumanization: async () => {},
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });

    await seedDefaultPlans();
  });

  it("enforces authentication, admin role, and verified TOTP MFA on all admin endpoints", async () => {
    // Unauthenticated
    const unauth = await request(app).get(API_ROUTES.admin.overview);
    expect(unauth.status).toBe(401);

    // Ordinary user -> 403 FORBIDDEN
    await request(app).post(API_ROUTES.auth.register).send({
      name: "Regular User",
      email: "regular.p7@example.com",
      password: "UserPass12345!",
      confirmPassword: "UserPass12345!",
      acceptTerms: true
    });
    const uLogin = await request(app).post(API_ROUTES.auth.login).send({
      email: "regular.p7@example.com",
      password: "UserPass12345!"
    });
    const uCookies = extractCookies(uLogin.headers["set-cookie"]);

    for (const path of [
      API_ROUTES.admin.overview,
      API_ROUTES.admin.analytics,
      API_ROUTES.admin.users,
      API_ROUTES.admin.jobs,
      API_ROUTES.admin.auditLogs
    ]) {
      const res = await request(app).get(path).set("Cookie", cookieHeader(uCookies));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
    }

    // Admin without MFA -> 403 MFA_REQUIRED
    const adminHash = await hashPassword("AdminPass12345!", {
      memoryCost: 16384,
      timeCost: 2,
      parallelism: 1
    });
    await UserModel.create({
      name: "PreMfa Admin",
      email: "admin.mfa@example.com",
      emailNormalized: "admin.mfa@example.com",
      passwordHash: adminHash,
      role: "admin",
      status: "active",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date()
    });
    const preMfaLogin = await request(app).post(API_ROUTES.auth.login).send({
      email: "admin.mfa@example.com",
      password: "AdminPass12345!"
    });
    const preMfaCookies = extractCookies(preMfaLogin.headers["set-cookie"]);
    const preMfaOverview = await request(app)
      .get(API_ROUTES.admin.overview)
      .set("Cookie", cookieHeader(preMfaCookies));
    expect(preMfaOverview.status).toBe(403);
    expect(preMfaOverview.body.error.code).toBe("MFA_REQUIRED");
  });

  it("computes accurate overview KPIs and UTC time-series analytics without double-counting", async () => {
    const { adminCookies } = await createVerifiedAdminSession(app, "admin.analytics@example.com");

    const reg = await request(app).post(API_ROUTES.auth.register).send({
      name: "Analytics User",
      email: "analytics.user@example.com",
      password: "UserPass12345!",
      confirmPassword: "UserPass12345!",
      acceptTerms: true
    });
    const userId = new Types.ObjectId(reg.body.data.user.id as string);
    const proPlan = await PlanModel.findOne({ slug: "pro" });

    // Seed payments:
    // 1. Captured + Fulfilled with partial refund (99900 - 20000 = 79900 net)
    await PaymentModel.create({
      userId,
      planId: proPlan!._id,
      internalOrderId: "int_1",
      razorpayOrderId: "order_1",
      razorpayPaymentId: "pay_1",
      amountInPaise: 99900,
      currency: "INR",
      status: "PARTIALLY_REFUNDED",
      fulfillmentStatus: "FULFILLED",
      refundedAmountInPaise: 20000,
      planSnapshot: {
        slug: proPlan!.slug,
        name: proPlan!.name,
        priceInPaise: proPlan!.priceInPaise,
        currency: proPlan!.currency,
        credits: proPlan!.credits,
        durationDays: proPlan!.durationDays
      },
      idempotencyKey: "pay-1"
    });
    // 2. Captured but NOT fulfilled yet (49900)
    await PaymentModel.create({
      userId,
      planId: proPlan!._id,
      internalOrderId: "int_2",
      razorpayOrderId: "order_2",
      razorpayPaymentId: "pay_2",
      amountInPaise: 49900,
      currency: "INR",
      status: "CAPTURED",
      fulfillmentStatus: "NOT_STARTED",
      refundedAmountInPaise: 0,
      planSnapshot: {
        slug: proPlan!.slug,
        name: proPlan!.name,
        priceInPaise: proPlan!.priceInPaise,
        currency: proPlan!.currency,
        credits: proPlan!.credits,
        durationDays: proPlan!.durationDays
      },
      idempotencyKey: "pay-2"
    });
    // 3. Failed payment (must NOT count toward captured/net revenue)
    await PaymentModel.create({
      userId,
      planId: proPlan!._id,
      internalOrderId: "int_3",
      razorpayOrderId: "order_3",
      amountInPaise: 99900,
      currency: "INR",
      status: "FAILED",
      fulfillmentStatus: "NOT_STARTED",
      refundedAmountInPaise: 0,
      planSnapshot: {
        slug: proPlan!.slug,
        name: proPlan!.name,
        priceInPaise: proPlan!.priceInPaise,
        currency: proPlan!.currency,
        credits: proPlan!.credits,
        durationDays: proPlan!.durationDays
      },
      idempotencyKey: "pay-3"
    });

    // Seed 1 completed job + result, and 1 failed job
    const completedJob = await HumanizationJobModel.create({
      userId,
      jobId: "hum_admin_ok",
      idempotencyKey: "hum-ok",
      status: "COMPLETED",
      inputText: "hello world",
      inputWordCount: 2,
      creditsRequired: 1,
      creditReservationId: new Types.ObjectId(),
      settings: { tone: "natural", style: "balanced", strength: "medium" },
      provider: "gemini",
      model: "gemini-2.5-flash"
    });
    await HumanizationResultModel.create({
      jobId: completedJob.jobId,
      humanizationJobId: completedJob._id,
      userId,
      humanizedText: "hi world",
      outputWordCount: 2,
      provider: "gemini",
      model: "gemini-2.5-flash",
      inputTokens: 120,
      outputTokens: 80,
      processingDurationMs: 450
    });
    await HumanizationJobModel.create({
      userId,
      jobId: "hum_admin_fail",
      idempotencyKey: "hum-fail",
      status: "FAILED",
      inputText: "hello world",
      inputWordCount: 2,
      creditsRequired: 1,
      creditReservationId: new Types.ObjectId(),
      settings: { tone: "natural", style: "balanced", strength: "medium" },
      provider: "gemini",
      model: "gemini-2.5-flash",
      errorCode: "AI_TIMEOUT"
    });

    const ovRes = await request(app)
      .get(API_ROUTES.admin.overview)
      .set("Cookie", cookieHeader(adminCookies));
    expect(ovRes.status).toBe(200);
    const ov = ovRes.body.data;
    expect(ov.users.total).toBe(2);
    expect(ov.payments.failedCount).toBe(1);
    expect(ov.payments.byCurrency).toHaveLength(1);
    expect(ov.payments.byCurrency[0]).toMatchObject({
      currency: "INR",
      grossCapturedInMinorUnits: 149800,
      fulfilledInMinorUnits: 99900,
      refundedInMinorUnits: 20000,
      netInMinorUnits: 129800,
      capturedCount: 2,
      fulfilledCount: 1,
      refundCount: 1
    });
    expect(ov.jobs).toMatchObject({
      total: 2,
      completed: 1,
      failed: 1,
      failureRatePercent: 50,
      totalInputTokens: 120,
      totalOutputTokens: 80,
      avgProcessingDurationMs: 450
    });
    expect(ov.aiCost.available).toBe(false);

    const today = new Date().toISOString().slice(0, 10);
    const analyticsRes = await request(app)
      .get(`${API_ROUTES.admin.analytics}?from=${today}&to=${today}&granularity=day`)
      .set("Cookie", cookieHeader(adminCookies));
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.series).toHaveLength(1);
    expect(analyticsRes.body.data.series[0]).toMatchObject({
      period: today,
      newUsers: 2,
      capturedPaymentsCount: 2,
      fulfilledPaymentsCount: 1,
      netRevenueInMinorUnits: 129800,
      jobsTotal: 2,
      jobsCompleted: 1,
      jobsFailed: 1
    });
  });

  it("manages users, suspends with session revocation + audit log, and filters jobs/audit logs", async () => {
    const { adminCookies, adminId } = await createVerifiedAdminSession(app, "admin.ops@example.com");

    await request(app).post(API_ROUTES.auth.register).send({
      name: "Target Customer",
      email: "target.p7@example.com",
      password: "UserPass12345!",
      confirmPassword: "UserPass12345!",
      acceptTerms: true
    });
    const loginRes = await request(app).post(API_ROUTES.auth.login).send({
      email: "target.p7@example.com",
      password: "UserPass12345!"
    });
    const targetCookies = extractCookies(loginRes.headers["set-cookie"]);
    const targetId = loginRes.body.data.user.id as string;

    // Search users
    const usersRes = await request(app)
      .get(`${API_ROUTES.admin.users}?search=target.p7`)
      .set("Cookie", cookieHeader(adminCookies));
    expect(usersRes.status).toBe(200);
    expect(usersRes.body.data.users).toHaveLength(1);
    expect(usersRes.body.data.users[0].id).toBe(targetId);

    // User detail
    const detailRes = await request(app)
      .get(API_ROUTES.admin.userById(targetId))
      .set("Cookie", cookieHeader(adminCookies));
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.activeSessionsCount).toBe(1);

    // Self-suspension prevented
    const selfSuspend = await request(app)
      .patch(API_ROUTES.admin.userStatus(adminId))
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({ status: "suspended", reason: "Testing self guard" });
    expect(selfSuspend.status).toBe(400);
    expect(selfSuspend.body.error.code).toBe("CANNOT_SUSPEND_SELF");

    // Suspend target user -> revokes sessions + writes AuditLog
    const suspendRes = await request(app)
      .patch(API_ROUTES.admin.userStatus(targetId))
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({ status: "suspended", reason: "Abuse investigation" });
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.data.user.status).toBe("suspended");

    // Suspended user's existing session is immediately rejected
    const meAfterSuspend = await request(app)
      .get(API_ROUTES.auth.me)
      .set("Cookie", cookieHeader(targetCookies));
    expect(meAfterSuspend.status).toBe(401);

    // Reactivate target user
    const reactivateRes = await request(app)
      .patch(API_ROUTES.admin.userStatus(targetId))
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({ status: "active", reason: "Investigation cleared" });
    expect(reactivateRes.status).toBe(200);
    expect(reactivateRes.body.data.user.status).toBe("active");

    // Audit logs pagination and filtering
    const logsRes = await request(app)
      .get(`${API_ROUTES.admin.auditLogs}?targetType=User&action=user.suspended`)
      .set("Cookie", cookieHeader(adminCookies));
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.data.logs).toHaveLength(1);
    expect(logsRes.body.data.logs[0]).toMatchObject({
      action: "user.suspended",
      targetType: "User",
      targetId,
      reason: "Abuse investigation"
    });
  });
});
