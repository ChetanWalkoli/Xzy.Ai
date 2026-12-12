import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import {
  AuditLogModel,
  CreditGrantModel,
  CreditLedgerModel,
  CreditWalletModel,
  DeletionRequestModel,
  DocumentModel,
  HumanizationJobModel,
  HumanizationResultModel,
  NotificationModel,
  PaymentModel,
  PlanModel,
  SessionModel,
  SupportMessageModel,
  SupportTicketModel,
  Types,
  UserModel,
  UserPlanModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import { API_ROUTES } from "@xzy/api-contracts";
import type { AccountDeletionJobPayload } from "@xzy/queues";
import { createApp } from "../app.js";
import { createMemoryRateLimitStore } from "../middleware/rate-limit.js";
import { PrivacyService } from "../modules/privacy/privacy.service.js";
import { seedDefaultPlans } from "../scripts/seed-plans.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_phase9_privacy_test?replicaSet=rs0";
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

describe("Phase 9 Stage B: DPDP Privacy Export & Deletion Request API (Real MongoDB rs0)", () => {
  let app: ReturnType<typeof createApp>;
  let queuedDeletions: AccountDeletionJobPayload[] = [];

  beforeAll(async () => {
    await connectDatabase(TEST_MONGO_URI);
    await DeletionRequestModel.syncIndexes();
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
      DocumentModel.deleteMany({}),
      HumanizationJobModel.deleteMany({}),
      HumanizationResultModel.deleteMany({}),
      NotificationModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      SupportTicketModel.deleteMany({}),
      SupportMessageModel.deleteMany({}),
      DeletionRequestModel.deleteMany({}),
      AuditLogModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    queuedDeletions = [];
    await Promise.all([
      UserModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditGrantModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      DocumentModel.deleteMany({}),
      HumanizationJobModel.deleteMany({}),
      HumanizationResultModel.deleteMany({}),
      NotificationModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      SupportTicketModel.deleteMany({}),
      SupportMessageModel.deleteMany({}),
      DeletionRequestModel.deleteMany({}),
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
      enqueueAccountDeletion: async (payload) => {
        queuedDeletions.push(payload);
      },
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });

    await seedDefaultPlans();
  });

  it("exports user-owned non-sensitive data only (excluding internal notes, secrets, and other users)", async () => {
    const unauth = await request(app).get(API_ROUTES.privacy.exportData);
    expect(unauth.status).toBe(401);

    const reg1 = await request(app).post(API_ROUTES.auth.register).send({
      name: "Privacy Owner",
      email: "owner.p9@example.com",
      password: "UserPass12345!",
      confirmPassword: "UserPass12345!",
      acceptTerms: true
    });
    const user1Id = new Types.ObjectId(reg1.body.data.user.id as string);
    const login1 = await request(app).post(API_ROUTES.auth.login).send({
      email: "owner.p9@example.com",
      password: "UserPass12345!"
    });
    const cookies1 = extractCookies(login1.headers["set-cookie"]);

    const reg2 = await request(app).post(API_ROUTES.auth.register).send({
      name: "Other Person",
      email: "other.p9@example.com",
      password: "UserPass12345!",
      confirmPassword: "UserPass12345!",
      acceptTerms: true
    });
    const user2Id = new Types.ObjectId(reg2.body.data.user.id as string);

    await DocumentModel.create([
      {
        userId: user1Id,
        title: "Owner Doc",
        originalText: "My original",
        humanizedText: "My humanized",
        wordCount: 2,
        tone: "natural",
        style: "balanced",
        strength: "medium"
      },
      {
        userId: user2Id,
        title: "Other User Secret Doc",
        originalText: "Secret other",
        humanizedText: "Secret other out",
        wordCount: 2,
        tone: "natural",
        style: "balanced",
        strength: "medium"
      }
    ]);

    const ticket = await SupportTicketModel.create({
      userId: user1Id,
      ticketNumber: "TKT-P9EXPORT",
      category: "account",
      subject: "Export Check",
      status: "open",
      priority: "normal",
      lastMessageAt: new Date()
    });
    await SupportMessageModel.create([
      {
        ticketId: ticket._id,
        senderId: user1Id,
        senderRole: "user",
        body: "Public user message",
        isInternalNote: false
      },
      {
        ticketId: ticket._id,
        senderId: user2Id,
        senderRole: "admin",
        body: "INTERNAL_SECRET_ADMIN_NOTE",
        isInternalNote: true
      }
    ]);

    const exportRes = await request(app)
      .get(API_ROUTES.privacy.exportData)
      .set("Cookie", cookieHeader(cookies1));

    expect(exportRes.status).toBe(200);
    expect(exportRes.headers["content-disposition"]).toMatch(/attachment; filename="xzy-data-export-/);
    expect(exportRes.headers["cache-control"]).toBe("no-store");

    const rawText = exportRes.text;
    expect(rawText).not.toContain("Other User Secret Doc");
    expect(rawText).not.toContain("INTERNAL_SECRET_ADMIN_NOTE");
    expect(rawText).not.toContain("passwordHash");
    expect(rawText).not.toContain("tokenHash");

    const parsed = JSON.parse(rawText) as {
      profile: { email: string };
      documents: Array<{ title: string }>;
      supportTickets: Array<{ messages: Array<{ body: string }> }>;
    };
    expect(parsed.profile.email).toBe("owner.p9@example.com");
    expect(parsed.documents).toHaveLength(1);
    expect(parsed.documents[0]?.title).toBe("Owner Doc");
    expect(parsed.supportTickets[0]?.messages).toHaveLength(1);
    expect(parsed.supportTickets[0]?.messages[0]?.body).toBe("Public user message");

    const audit = await AuditLogModel.findOne({
      actorId: user1Id,
      action: "privacy.data.exported"
    });
    expect(audit).not.toBeNull();
  });

  it("validates password + DELETE confirmation, revokes sessions, enqueues deletion, and audits", async () => {
    const reg = await request(app).post(API_ROUTES.auth.register).send({
      name: "Delete Target",
      email: "delete.p9@example.com",
      password: "UserPass12345!",
      confirmPassword: "UserPass12345!",
      acceptTerms: true
    });
    const userId = reg.body.data.user.id as string;
    const login = await request(app).post(API_ROUTES.auth.login).send({
      email: "delete.p9@example.com",
      password: "UserPass12345!"
    });
    const cookies = extractCookies(login.headers["set-cookie"]);

    // Wrong confirmText -> 400
    const badConfirm = await request(app)
      .post(API_ROUTES.privacy.deletionRequest)
      .set("Cookie", cookieHeader(cookies))
      .set("X-CSRF-Token", cookies.xzy_csrf!)
      .send({ password: "UserPass12345!", confirmText: "NOPE" });
    expect(badConfirm.status).toBe(400);

    // Wrong password -> 401
    const badPw = await request(app)
      .post(API_ROUTES.privacy.deletionRequest)
      .set("Cookie", cookieHeader(cookies))
      .set("X-CSRF-Token", cookies.xzy_csrf!)
      .send({ password: "WrongPassword123!", confirmText: "DELETE" });
    expect(badPw.status).toBe(401);
    expect(badPw.body.error.code).toBe("INVALID_CREDENTIALS");

    // Valid deletion request -> 201, sessions revoked, user pending_deletion, queued
    const okRes = await request(app)
      .post(API_ROUTES.privacy.deletionRequest)
      .set("Cookie", cookieHeader(cookies))
      .set("X-CSRF-Token", cookies.xzy_csrf!)
      .send({ password: "UserPass12345!", confirmText: "DELETE", reason: "No longer needed" });
    expect(okRes.status).toBe(201);
    expect(okRes.body.data.deletionRequest.status).toBe("requested");
    expect(queuedDeletions).toHaveLength(1);
    expect(queuedDeletions[0]?.userId).toBe(userId);

    // Existing session cookie is immediately rejected
    const meAfter = await request(app)
      .get(API_ROUTES.auth.me)
      .set("Cookie", cookieHeader(cookies));
    expect(meAfter.status).toBe(401);

    const userAfter = await UserModel.findById(userId);
    expect(userAfter?.status).toBe("pending_deletion");

    const audit = await AuditLogModel.findOne({ action: "privacy.deletion.requested" });
    expect(audit).not.toBeNull();
  });

  it("exports creditGrants expiry, retained vs scrubbed humanization text, and paginates multi-batch datasets without duplicates", async () => {
    const reg = await request(app).post(API_ROUTES.auth.register).send({
      name: "Batch Exporter",
      email: "batch.export@example.com",
      password: "UserPass12345!",
      confirmPassword: "UserPass12345!",
      acceptTerms: true
    });
    const userId = new Types.ObjectId(reg.body.data.user.id as string);
    const login = await request(app).post(API_ROUTES.auth.login).send({
      email: "batch.export@example.com",
      password: "UserPass12345!"
    });
    const cookies = extractCookies(login.headers["set-cookie"]);

    const wallet = await CreditWalletModel.findOne({ userId });
    expect(wallet).not.toBeNull();

    const expDate = new Date("2027-03-15T00:00:00.000Z");
    await CreditGrantModel.create({
      userId,
      walletId: wallet!._id,
      bucket: "plan",
      sourceType: "PLAN_GRANT",
      referenceType: "payment",
      referenceId: "pay_export_test",
      idempotencyKey: "export-grant-1",
      initialAmount: 500,
      remainingAmount: 420,
      reservedAmount: 0,
      consumedAmount: 80,
      expiredAmount: 0,
      expiresAt: expDate,
      status: "ACTIVE"
    });

    // Insert 5 documents and 2 humanization jobs (1 retained, 1 scrubbed "[DELETED]")
    for (let i = 1; i <= 5; i += 1) {
      await DocumentModel.create({
        userId,
        title: `Batch Doc ${i}`,
        originalText: `Orig ${i}`,
        humanizedText: `Hum ${i}`,
        wordCount: 2,
        tone: "natural",
        style: "balanced",
        strength: "medium"
      });
    }

    const fakeReservationId = new Types.ObjectId();
    const retainedJob = await HumanizationJobModel.create({
      userId,
      jobId: "hum_export_retained",
      idempotencyKey: "hum-exp-1",
      status: "COMPLETED",
      inputText: "Retained original paragraph",
      inputWordCount: 3,
      creditsRequired: 1,
      creditReservationId: fakeReservationId,
      settings: { tone: "natural", style: "balanced", strength: "medium" }
    });
    await HumanizationResultModel.create({
      jobId: retainedJob.jobId,
      humanizationJobId: retainedJob._id,
      userId,
      humanizedText: "Retained humanized output",
      outputWordCount: 3,
      provider: "gemini",
      model: "gemini-test",
      inputTokens: 5,
      outputTokens: 5,
      processingDurationMs: 50
    });
    await HumanizationJobModel.create({
      userId,
      jobId: "hum_export_scrubbed",
      idempotencyKey: "hum-exp-2",
      status: "CANCELLED",
      inputText: "[DELETED]",
      inputWordCount: 3,
      creditsRequired: 1,
      creditReservationId: new Types.ObjectId(),
      settings: { tone: "natural", style: "balanced", strength: "medium" }
    });

    // Multi-batch cursor pagination test with small batchSize=2
    const sessionDoc = await SessionModel.findOne({ userId });
    const smallBatchService = new PrivacyService(undefined, { exportBatchSize: 2 });
    const batched = await smallBatchService.exportUserData(userId, sessionDoc!._id, "127.0.0.1");

    expect(batched.exportMetadata.complete).toBe(true);
    expect(batched.exportMetadata.batchSize).toBe(2);
    expect(batched.exportMetadata.truncatedCategories).toEqual([]);
    expect(batched.documents).toHaveLength(5);
    expect(new Set(batched.documents.map((d) => d.id)).size).toBe(5);

    const paidGrant = batched.creditGrants.find((g) => g.referenceId === "pay_export_test");
    expect(paidGrant).toBeDefined();
    expect(paidGrant?.expiresAt).toBe(expDate.toISOString());
    expect(paidGrant?.remainingAmount).toBe(420);

    const retainedExport = batched.humanizationJobs.find((j) => j.jobId === "hum_export_retained");
    const scrubbedExport = batched.humanizationJobs.find((j) => j.jobId === "hum_export_scrubbed");
    expect(retainedExport?.inputText).toBe("Retained original paragraph");
    expect(retainedExport?.humanizedText).toBe("Retained humanized output");
    expect(scrubbedExport?.inputText).toBeNull();
    expect(scrubbedExport?.humanizedText).toBeNull();

    // Empty categories handled cleanly
    expect(batched.payments).toEqual([]);
    expect(batched.supportTickets).toEqual([]);

    // HTTP export returns attachment headers, no-store, and includes creditGrants + inputText
    const httpRes = await request(app)
      .get(API_ROUTES.privacy.exportData)
      .set("Cookie", cookieHeader(cookies));
    expect(httpRes.status).toBe(200);
    expect(httpRes.headers["cache-control"]).toBe("no-store");
    expect(httpRes.headers["content-disposition"]).toMatch(
      /^attachment; filename="xzy-data-export-\d{4}-\d{2}-\d{2}\.json"$/
    );
    const httpPayload = JSON.parse(httpRes.text) as typeof batched;
    expect(httpPayload.documents).toHaveLength(5);
    expect(httpPayload.creditGrants.some((g) => g.expiresAt === expDate.toISOString())).toBe(true);
    expect(httpPayload.exportMetadata.complete).toBe(true);
  });
});
