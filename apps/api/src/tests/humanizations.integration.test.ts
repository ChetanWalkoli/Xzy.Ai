import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import {
  CreditGrantModel,
  CreditLedgerModel,
  CreditReservationModel,
  CreditWalletModel,
  HumanizationJobModel,
  HumanizationResultModel,
  OutboxEventModel,
  PlanModel,
  SessionModel,
  UserModel,
  UserPlanModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import { API_ROUTES } from "@xzy/api-contracts";
import type { EmailJobPayload, HumanizationJobPayload } from "@xzy/queues";
import { createApp } from "../app.js";
import { createMemoryRateLimitStore } from "../middleware/rate-limit.js";
import { seedDefaultPlans } from "../scripts/seed-plans.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_phase4_api_test?replicaSet=rs0";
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

describe("Phase 4 Humanization API & Credit Integration (Real MongoDB rs0)", () => {
  const enqueuedEmails: EmailJobPayload[] = [];
  const enqueuedJobs: HumanizationJobPayload[] = [];
  let shouldFailQueue = false;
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
      OutboxEventModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    enqueuedEmails.length = 0;
    enqueuedJobs.length = 0;
    shouldFailQueue = false;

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
      OutboxEventModel.deleteMany({})
    ]);
    await seedDefaultPlans();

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
      enqueueHumanization: async (payload) => {
        if (shouldFailQueue) {
          throw new Error("Redis unavailable");
        }
        enqueuedJobs.push(payload);
      },
      healthDeps: {
        checkDb: async () => true,
        checkRedis: async () => true
      }
    });
  });

  async function registerAndLogin(email: string, verify = true) {
    await request(app).post(API_ROUTES.auth.register).send({
      name: "Test Writer",
      email,
      password: "Password12345!",
      confirmPassword: "Password12345!",
      acceptTerms: true
    });

    if (verify) {
      const verifyUrl = enqueuedEmails.find((e) => e.to === email)!.actionUrl!;
      const token = new URL(verifyUrl).searchParams.get("token")!;
      await request(app).post(API_ROUTES.auth.verifyEmail).send({ token });
    }

    const login = await request(app).post(API_ROUTES.auth.login).send({
      email,
      password: "Password12345!"
    });
    return {
      userId: login.body.data.user.id as string,
      cookies: extractCookies(login.headers["set-cookie"])
    };
  }

  it("rejects unauthenticated, unverified, empty, over-word-limit, and insufficient-credit submissions", async () => {
    const unauth = await request(app)
      .post(API_ROUTES.humanizations.create)
      .send({ text: "Hello world" });
    expect(unauth.status).toBe(401);

    // Unverified user
    const unverified = await registerAndLogin("unverified@example.com", false);
    const unverifiedRes = await request(app)
      .post(API_ROUTES.humanizations.create)
      .set("Cookie", cookieHeader(unverified.cookies))
      .set("X-CSRF-Token", unverified.cookies.xzy_csrf!)
      .send({ text: "Hello world" });
    expect(unverifiedRes.status).toBe(403);
    expect(unverifiedRes.body.error.code).toBe("EMAIL_NOT_VERIFIED");

    // Verified user
    const verified = await registerAndLogin("verified@example.com", true);

    const emptyRes = await request(app)
      .post(API_ROUTES.humanizations.create)
      .set("Cookie", cookieHeader(verified.cookies))
      .set("X-CSRF-Token", verified.cookies.xzy_csrf!)
      .send({ text: "   \n  " });
    expect(emptyRes.status).toBe(400);

    // Over 500-word Free plan limit
    const tooManyWords = Array.from({ length: 505 }, (_, i) => `word${i}`).join(" ");
    const limitRes = await request(app)
      .post(API_ROUTES.humanizations.create)
      .set("Cookie", cookieHeader(verified.cookies))
      .set("X-CSRF-Token", verified.cookies.xzy_csrf!)
      .send({ text: tooManyWords });
    expect(limitRes.status).toBe(422);
    expect(limitRes.body.error.code).toBe("PLAN_WORD_LIMIT_EXCEEDED");

    // Insufficient credits
    await CreditWalletModel.updateOne(
      { userId: verified.userId },
      { $set: { planCredits: 0, promoCredits: 0, availableCredits: 0 } }
    );
    const noCredits = await request(app)
      .post(API_ROUTES.humanizations.create)
      .set("Cookie", cookieHeader(verified.cookies))
      .set("X-CSRF-Token", verified.cookies.xzy_csrf!)
      .send({ text: "This needs one credit." });
    expect(noCredits.status).toBe(402);
    expect(noCredits.body.error.code).toBe("INSUFFICIENT_CREDITS");
  });

  it("reserves credits, creates outbox+job, deduplicates idempotencyKey, and handles queue failures safely", async () => {
    const user = await registerAndLogin("writer@example.com", true);

    // 105 words -> 2 credits
    const text105 = Array.from({ length: 105 }, (_, i) => `word${i}`).join(" ");
    const sub1 = await request(app)
      .post(API_ROUTES.humanizations.create)
      .set("Cookie", cookieHeader(user.cookies))
      .set("X-CSRF-Token", user.cookies.xzy_csrf!)
      .set("Idempotency-Key", "idem-hum-105")
      .send({
        text: text105,
        settings: { tone: "professional", style: "concise", strength: "strong" }
      });

    expect(sub1.status).toBe(202);
    expect(sub1.body.data.job.status).toBe("QUEUED");
    expect(sub1.body.data.job.inputWordCount).toBe(105);
    expect(sub1.body.data.job.creditsRequired).toBe(2);
    expect(enqueuedJobs).toHaveLength(1);

    const wallet = await CreditWalletModel.findOne({ userId: user.userId });
    expect(wallet?.availableCredits).toBe(98);
    expect(wallet?.reservedCredits).toBe(2);

    // Duplicate idempotencyKey returns same job without double-reserving
    const dup = await request(app)
      .post(API_ROUTES.humanizations.create)
      .set("Cookie", cookieHeader(user.cookies))
      .set("X-CSRF-Token", user.cookies.xzy_csrf!)
      .set("Idempotency-Key", "idem-hum-105")
      .send({ text: text105 });
    expect(dup.status).toBe(202);
    expect(dup.body.data.job.jobId).toBe(sub1.body.data.job.jobId);
    expect(enqueuedJobs).toHaveLength(1);

    // Queue failure keeps job PENDING + Outbox PENDING for recovery
    shouldFailQueue = true;
    const deferred = await request(app)
      .post(API_ROUTES.humanizations.create)
      .set("Cookie", cookieHeader(user.cookies))
      .set("X-CSRF-Token", user.cookies.xzy_csrf!)
      .set("Idempotency-Key", "idem-hum-deferred")
      .send({ text: "Short text while queue is down." });
    expect(deferred.status).toBe(202);
    expect(deferred.body.data.job.status).toBe("PENDING");

    const outbox = await OutboxEventModel.findOne({
      aggregateId: deferred.body.data.job.jobId
    });
    expect(outbox?.status).toBe("PENDING");
  });

  it("enforces ownership, cancellation refund, history pagination, and rate limiting", async () => {
    const userA = await registerAndLogin("usera@example.com", true);
    const userB = await registerAndLogin("userb@example.com", true);

    const sub = await request(app)
      .post(API_ROUTES.humanizations.create)
      .set("Cookie", cookieHeader(userA.cookies))
      .set("X-CSRF-Token", userA.cookies.xzy_csrf!)
      .send({ text: "User A private text." });
    const jobId = sub.body.data.job.jobId as string;

    // User B cannot access or cancel User A's job
    const bStatus = await request(app)
      .get(API_ROUTES.humanizations.byId(jobId))
      .set("Cookie", cookieHeader(userB.cookies));
    expect(bStatus.status).toBe(404);

    const bCancel = await request(app)
      .post(API_ROUTES.humanizations.cancel(jobId))
      .set("Cookie", cookieHeader(userB.cookies))
      .set("X-CSRF-Token", userB.cookies.xzy_csrf!);
    expect(bCancel.status).toBe(404);

    // User A status omits raw inputText
    const aStatus = await request(app)
      .get(API_ROUTES.humanizations.byId(jobId))
      .set("Cookie", cookieHeader(userA.cookies));
    expect(aStatus.status).toBe(200);
    expect(aStatus.body.data.job.inputText).toBeUndefined();

    // User A cancels QUEUED job -> refunds 1 credit
    const cancelRes = await request(app)
      .post(API_ROUTES.humanizations.cancel(jobId))
      .set("Cookie", cookieHeader(userA.cookies))
      .set("X-CSRF-Token", userA.cookies.xzy_csrf!);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.job.status).toBe("CANCELLED");

    const walletAfter = await CreditWalletModel.findOne({ userId: userA.userId });
    expect(walletAfter?.availableCredits).toBe(100);
    expect(walletAfter?.reservedCredits).toBe(0);

    // History lists cancelled job
    const histRes = await request(app)
      .get(`${API_ROUTES.humanizations.list}?status=CANCELLED&page=1&limit=10`)
      .set("Cookie", cookieHeader(userA.cookies));
    expect(histRes.status).toBe(200);
    expect(histRes.body.data.items).toHaveLength(1);
    expect(histRes.body.meta.pagination.total).toBe(1);

    // Rate limit enforcement (20/min)
    for (let i = 0; i < 19; i++) {
      const r = await request(app)
        .post(API_ROUTES.humanizations.create)
        .set("Cookie", cookieHeader(userA.cookies))
        .set("X-CSRF-Token", userA.cookies.xzy_csrf!)
        .send({ text: `Rate check ${i}` });
      expect(r.status).toBe(202);
    }
    const rateBlocked = await request(app)
      .post(API_ROUTES.humanizations.create)
      .set("Cookie", cookieHeader(userA.cookies))
      .set("X-CSRF-Token", userA.cookies.xzy_csrf!)
      .send({ text: "Rate check blocked" });
    expect(rateBlocked.status).toBe(429);
    expect(rateBlocked.body.error.code).toBe("RATE_LIMITED");
  });
});
