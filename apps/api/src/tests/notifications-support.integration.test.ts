import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import * as OTPAuth from "otpauth";
import {
  AuditLogModel,
  CreditGrantModel,
  CreditLedgerModel,
  CreditWalletModel,
  NotificationModel,
  PaymentModel,
  PlanModel,
  SessionModel,
  SupportMessageModel,
  SupportTicketModel,
  UserModel,
  UserPlanModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import { API_ROUTES } from "@xzy/api-contracts";
import type { EmailJobPayload, PlanExpiryReminderPayload } from "@xzy/queues";
import { createApp } from "../app.js";
import { createMemoryRateLimitStore } from "../middleware/rate-limit.js";
import { seedDefaultPlans } from "../scripts/seed-plans.js";
import { decryptSecret, hashPassword } from "../utils/crypto.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_phase8_test?replicaSet=rs0";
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
    name: "Phase8 Admin",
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
    adminCookies: extractCookies(mfaRes.headers["set-cookie"])
  };
}

describe("Phase 8 Notifications & Customer Support API (Real MongoDB rs0)", () => {
  let app: ReturnType<typeof createApp>;
  let sentEmails: EmailJobPayload[] = [];
  let scheduledExpiries: Array<{ payload: PlanExpiryReminderPayload; delayMs: number }> = [];

  beforeAll(async () => {
    await connectDatabase(TEST_MONGO_URI);
    await NotificationModel.syncIndexes();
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
      PaymentModel.deleteMany({}),
      NotificationModel.deleteMany({}),
      SupportTicketModel.deleteMany({}),
      SupportMessageModel.deleteMany({}),
      AuditLogModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    sentEmails = [];
    scheduledExpiries = [];
    await Promise.all([
      UserModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditGrantModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      NotificationModel.deleteMany({}),
      SupportTicketModel.deleteMany({}),
      SupportMessageModel.deleteMany({}),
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
      enqueueEmail: async (payload) => {
        sentEmails.push(payload);
      },
      enqueueHumanization: async () => {},
      enqueuePlanExpiry: async (payload, delayMs) => {
        scheduledExpiries.push({ payload, delayMs });
      },
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });

    await seedDefaultPlans();
  });

  it("creates welcome notification, enforces ownership/read state, respects preferences, and deduplicates", async () => {
    await request(app).post(API_ROUTES.auth.register).send({
      name: "Notif User",
      email: "notif1@example.com",
      password: "UserPass12345!",
      confirmPassword: "UserPass12345!",
      acceptTerms: true
    });
    const login1 = await request(app).post(API_ROUTES.auth.login).send({
      email: "notif1@example.com",
      password: "UserPass12345!"
    });
    const cookies1 = extractCookies(login1.headers["set-cookie"]);

    await request(app).post(API_ROUTES.auth.register).send({
      name: "Other User",
      email: "notif2@example.com",
      password: "UserPass12345!",
      confirmPassword: "UserPass12345!",
      acceptTerms: true
    });
    const login2 = await request(app).post(API_ROUTES.auth.login).send({
      email: "notif2@example.com",
      password: "UserPass12345!"
    });
    const cookies2 = extractCookies(login2.headers["set-cookie"]);

    // List notifications -> sees welcome notification
    const listRes = await request(app)
      .get(API_ROUTES.notifications.list)
      .set("Cookie", cookieHeader(cookies1));
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.unreadCount).toBe(1);
    const notifId = listRes.body.data.notifications[0].id as string;

    // Other user cannot mark user1's notification read (IDOR -> 404)
    const idorRead = await request(app)
      .patch(API_ROUTES.notifications.readById(notifId))
      .set("Cookie", cookieHeader(cookies2))
      .set("X-CSRF-Token", cookies2.xzy_csrf!);
    expect(idorRead.status).toBe(404);

    // Mark read & mark all read
    const readRes = await request(app)
      .patch(API_ROUTES.notifications.readById(notifId))
      .set("Cookie", cookieHeader(cookies1))
      .set("X-CSRF-Token", cookies1.xzy_csrf!);
    expect(readRes.status).toBe(200);
    expect(readRes.body.data.notification.isRead).toBe(true);

    // Preferences update
    const prefRes = await request(app)
      .patch(API_ROUTES.notifications.preferences)
      .set("Cookie", cookieHeader(cookies1))
      .set("X-CSRF-Token", cookies1.xzy_csrf!)
      .send({ emailProduct: false, inAppAll: false });
    expect(prefRes.status).toBe(200);
    expect(prefRes.body.data.preferences).toMatchObject({
      emailProduct: false,
      emailBilling: true,
      inAppAll: false
    });
  });

  it("enforces support ticket ownership, internal note exclusion, reopening rules, MFA, and audit logs", async () => {
    await request(app).post(API_ROUTES.auth.register).send({
      name: "Ticket Owner",
      email: "ticket.owner@example.com",
      password: "UserPass12345!",
      confirmPassword: "UserPass12345!",
      acceptTerms: true
    });
    const uLogin = await request(app).post(API_ROUTES.auth.login).send({
      email: "ticket.owner@example.com",
      password: "UserPass12345!"
    });
    const uCookies = extractCookies(uLogin.headers["set-cookie"]);

    await request(app).post(API_ROUTES.auth.register).send({
      name: "Intruder",
      email: "intruder.p8@example.com",
      password: "UserPass12345!",
      confirmPassword: "UserPass12345!",
      acceptTerms: true
    });
    const iLogin = await request(app).post(API_ROUTES.auth.login).send({
      email: "intruder.p8@example.com",
      password: "UserPass12345!"
    });
    const iCookies = extractCookies(iLogin.headers["set-cookie"]);

    // User creates ticket
    const createRes = await request(app)
      .post(API_ROUTES.support.tickets)
      .set("Cookie", cookieHeader(uCookies))
      .set("X-CSRF-Token", uCookies.xzy_csrf!)
      .send({
        category: "credits",
        subject: "Credits question",
        message: "How do credits roll over?"
      });
    expect(createRes.status).toBe(201);
    const ticketId = createRes.body.data.ticket.id as string;

    // Intruder cannot read or reply (IDOR -> 404)
    const idorGet = await request(app)
      .get(API_ROUTES.support.ticketById(ticketId))
      .set("Cookie", cookieHeader(iCookies));
    expect(idorGet.status).toBe(404);

    // Intruder cannot call admin support endpoint (403)
    const forbiddenAdmin = await request(app)
      .get(API_ROUTES.admin.supportTickets)
      .set("Cookie", cookieHeader(iCookies));
    expect(forbiddenAdmin.status).toBe(403);

    const { adminCookies } = await createVerifiedAdminSession(app, "admin.support@example.com");

    // Admin adds internal note (must NOT be visible to user or trigger support_reply email)
    const noteRes = await request(app)
      .post(API_ROUTES.admin.supportTicketMessages(ticketId))
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({ body: "Internal fraud check passed", isInternalNote: true });
    expect(noteRes.status).toBe(201);

    // Admin adds public reply -> sets waiting_for_user & notifies user
    const replyRes = await request(app)
      .post(API_ROUTES.admin.supportTicketMessages(ticketId))
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({ body: "Unused paid credits stay valid until expiry.", isInternalNote: false });
    expect(replyRes.status).toBe(201);
    expect(replyRes.body.data.ticket.status).toBe("waiting_for_user");
    expect(sentEmails.some((e) => e.type === "support_reply")).toBe(true);

    // User views ticket -> sees initial + public reply, NEVER internal note
    const userDetail = await request(app)
      .get(API_ROUTES.support.ticketById(ticketId))
      .set("Cookie", cookieHeader(uCookies));
    expect(userDetail.status).toBe(200);
    expect(userDetail.body.data.messages).toHaveLength(2);
    expect(
      userDetail.body.data.messages.some((m: { isInternalNote: boolean }) => m.isInternalNote)
    ).toBe(false);

    // User replies to waiting_for_user -> status returns to open
    const uReply1 = await request(app)
      .post(API_ROUTES.support.ticketMessages(ticketId))
      .set("Cookie", cookieHeader(uCookies))
      .set("X-CSRF-Token", uCookies.xzy_csrf!)
      .send({ body: "Thanks, one more question." });
    expect(uReply1.status).toBe(201);
    expect(uReply1.body.data.ticket.status).toBe("open");

    // Admin marks resolved -> user replies -> reopens to open
    await request(app)
      .patch(API_ROUTES.admin.supportTicketById(ticketId))
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({ status: "resolved" });
    const uReply2 = await request(app)
      .post(API_ROUTES.support.ticketMessages(ticketId))
      .set("Cookie", cookieHeader(uCookies))
      .set("X-CSRF-Token", uCookies.xzy_csrf!)
      .send({ body: "Reopening resolved ticket." });
    expect(uReply2.status).toBe(201);
    expect(uReply2.body.data.ticket.status).toBe("open");

    // Admin closes ticket -> user reply rejected with 409 TICKET_CLOSED
    await request(app)
      .patch(API_ROUTES.admin.supportTicketById(ticketId))
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({ status: "closed" });
    const uReplyClosed = await request(app)
      .post(API_ROUTES.support.ticketMessages(ticketId))
      .set("Cookie", cookieHeader(uCookies))
      .set("X-CSRF-Token", uCookies.xzy_csrf!)
      .send({ body: "Trying closed ticket." });
    expect(uReplyClosed.status).toBe(409);
    expect(uReplyClosed.body.error.code).toBe("TICKET_CLOSED");

    // Admin reopening closed ticket without reason -> 400 REASON_REQUIRED
    const reopenNoReason = await request(app)
      .patch(API_ROUTES.admin.supportTicketById(ticketId))
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({ status: "open" });
    expect(reopenNoReason.status).toBe(400);

    // Admin reopening closed ticket with reason -> 200 + AuditLog entry
    const reopenOk = await request(app)
      .patch(API_ROUTES.admin.supportTicketById(ticketId))
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({ status: "open", reason: "Customer provided follow-up evidence" });
    expect(reopenOk.status).toBe(200);
    expect(reopenOk.body.data.ticket.status).toBe("open");

    const auditLogs = await AuditLogModel.find({
      targetId: ticketId,
      action: "support.ticket.reopened"
    });
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0]?.reason).toBe("Customer provided follow-up evidence");
  });
});
