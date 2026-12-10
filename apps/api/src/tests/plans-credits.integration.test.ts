import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import * as OTPAuth from "otpauth";
import {
  AuditLogModel,
  CreditGrantModel,
  CreditLedgerModel,
  CreditReservationModel,
  CreditWalletModel,
  PlanModel,
  SessionModel,
  UserModel,
  UserPlanModel,
  connectDatabase,
  disconnectDatabase,
  withMongoTransaction
} from "@xzy/database";
import { API_ROUTES } from "@xzy/api-contracts";
import { createApp } from "../app.js";
import { createMemoryRateLimitStore } from "../middleware/rate-limit.js";
import { CreditsService } from "../modules/credits/credits.service.js";
import { PlansService } from "../modules/plans/plans.service.js";
import { seedDefaultPlans } from "../scripts/seed-plans.js";
import { decryptSecret, hashPassword } from "../utils/crypto.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_phase3_test?replicaSet=rs0";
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

describe("Phase 3 Plans & Credit Engine (Real MongoDB rs0)", () => {
  let app: ReturnType<typeof createApp>;
  let creditsService: CreditsService;
  let plansService: PlansService;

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
      AuditLogModel.deleteMany({})
    ]);
    await seedDefaultPlans();

    creditsService = new CreditsService({ creditRolloverEnabled: false });
    plansService = new PlansService(creditsService);

    app = createApp({
      environment: "test",
      webBaseUrl: "http://localhost:5173",
      allowedOrigins: ["http://localhost:5173"],
      sessionTtlHours: 24,
      cookieConfig: { domain: "", secure: false, sameSite: "lax" },
      argon2: { memoryCost: 16384, timeCost: 2, parallelism: 1 },
      mfaEncryptionKey: TEST_MFA_KEY,
      rateLimitStore: createMemoryRateLimitStore(),
      enqueueEmail: async () => {},
      healthDeps: {
        checkDb: async () => true,
        checkRedis: async () => true
      }
    });
  });

  it("lists public active plans, hides inactive/private plans, and gates admin plan CRUD", async () => {
    await PlanModel.create({
      name: "Internal Hidden",
      slug: "internal-hidden",
      description: "Private enterprise plan",
      priceInPaise: 500000,
      currency: "INR",
      billingInterval: "one_time_30d",
      durationDays: 30,
      credits: 20000,
      wordLimit: 10000,
      isActive: false,
      isPublic: false,
      sortOrder: 99
    });

    const pubRes = await request(app).get(API_ROUTES.plans.list);
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.data.plans.map((p: { slug: string }) => p.slug)).toEqual([
      "free",
      "pro",
      "business"
    ]);

    const hiddenRes = await request(app).get(API_ROUTES.plans.bySlug("internal-hidden"));
    expect(hiddenRes.status).toBe(404);

    // Register normal user -> blocked from /admin/plans
    await request(app).post(API_ROUTES.auth.register).send({
      name: "Normal",
      email: "norm@example.com",
      password: "Password12345!",
      confirmPassword: "Password12345!",
      acceptTerms: true
    });
    const uLogin = await request(app).post(API_ROUTES.auth.login).send({
      email: "norm@example.com",
      password: "Password12345!"
    });
    const uCookies = extractCookies(uLogin.headers["set-cookie"]);

    const forbidden = await request(app)
      .post(API_ROUTES.admin.plans)
      .set("Cookie", cookieHeader(uCookies))
      .set("X-CSRF-Token", uCookies.xzy_csrf!)
      .send({
        name: "Starter",
        slug: "starter",
        description: "Test starter",
        priceInPaise: 9900,
        durationDays: 30,
        credits: 300,
        wordLimit: 1000
      });
    expect(forbidden.status).toBe(403);
  });

  it("auto-grants free plan on registration, prevents free-plan farming, and handles expiration", async () => {
    const reg = await request(app).post(API_ROUTES.auth.register).send({
      name: "Free User",
      email: "free@example.com",
      password: "Password12345!",
      confirmPassword: "Password12345!",
      acceptTerms: true
    });
    expect(reg.status).toBe(201);
    const userId = reg.body.data.user.id as string;

    const login = await request(app).post(API_ROUTES.auth.login).send({
      email: "free@example.com",
      password: "Password12345!"
    });
    const cookies = extractCookies(login.headers["set-cookie"]);

    const walletRes = await request(app)
      .get(API_ROUTES.credits.wallet)
      .set("Cookie", cookieHeader(cookies));
    expect(walletRes.status).toBe(200);
    expect(walletRes.body.data.wallet.availableCredits).toBe(100);
    expect(walletRes.body.data.wallet.lifetimeEarned).toBe(100);

    // Duplicate free plan activation blocked
    const dupFree = await request(app)
      .post(API_ROUTES.billing.activateFreePlan)
      .set("Cookie", cookieHeader(cookies))
      .set("X-CSRF-Token", cookies.xzy_csrf!);
    expect(dupFree.status).toBe(409);

    // Even if free plan is marked expired, user cannot re-claim free plan credits
    await UserPlanModel.updateOne({ userId, status: "active" }, { $set: { status: "expired" } });
    const reClaim = await request(app)
      .post(API_ROUTES.billing.activateFreePlan)
      .set("Cookie", cookieHeader(cookies))
      .set("X-CSRF-Token", cookies.xzy_csrf!);
    expect(reClaim.status).toBe(409);
    expect(reClaim.body.error.code).toBe("FREE_PLAN_ALREADY_USED");
  });

  it("executes full reservation -> finalize & reservation -> refund lifecycles with idempotency", async () => {
    const reg = await request(app).post(API_ROUTES.auth.register).send({
      name: "Credit User",
      email: "credits@example.com",
      password: "Password12345!",
      confirmPassword: "Password12345!",
      acceptTerms: true
    });
    const userId = reg.body.data.user.id as string;

    // Reserve 25 credits
    const res1 = await creditsService.reserveCredits(
      userId,
      25,
      { referenceType: "job", referenceId: "job-1" },
      "idem-res-1"
    );
    expect(res1.wallet.availableCredits).toBe(75);
    expect(res1.wallet.reservedCredits).toBe(25);

    // Duplicate reservation idempotency returns same reservation without double debit
    const res1Dup = await creditsService.reserveCredits(
      userId,
      25,
      { referenceType: "job", referenceId: "job-1" },
      "idem-res-1"
    );
    expect(res1Dup.reservation.id).toBe(res1.reservation.id);
    expect(res1Dup.wallet.availableCredits).toBe(75);

    // Finalize reservation
    const fin1 = await creditsService.finalizeReservation(res1.reservation.id);
    expect(fin1.reservation.status).toBe("FINALIZED");
    expect(fin1.wallet.availableCredits).toBe(75);
    expect(fin1.wallet.reservedCredits).toBe(0);
    expect(fin1.wallet.lifetimeConsumed).toBe(25);

    // Duplicate finalize is idempotent; refunding finalized reservation fails with 409
    const finDup = await creditsService.finalizeReservation(res1.reservation.id);
    expect(finDup.wallet.lifetimeConsumed).toBe(25);
    await expect(creditsService.refundReservation(res1.reservation.id)).rejects.toThrow(
      /Cannot transition reservation/
    );

    // Reserve 30 credits then refund
    const res2 = await creditsService.reserveCredits(
      userId,
      30,
      { referenceType: "job", referenceId: "job-2" },
      "idem-res-2"
    );
    expect(res2.wallet.availableCredits).toBe(45);

    const ref2 = await creditsService.refundReservation(res2.reservation.id, "Job failed");
    expect(ref2.reservation.status).toBe("REFUNDED");
    expect(ref2.wallet.availableCredits).toBe(75);
    expect(ref2.wallet.reservedCredits).toBe(0);

    // Duplicate refund is idempotent; finalizing refunded reservation fails with 409
    const ref2Dup = await creditsService.refundReservation(res2.reservation.id);
    expect(ref2Dup.wallet.availableCredits).toBe(75);
    await expect(creditsService.finalizeReservation(res2.reservation.id)).rejects.toThrow(
      /Cannot finalize reservation/
    );

    // Insufficient credits check
    await expect(
      creditsService.reserveCredits(
        userId,
        100,
        { referenceType: "job", referenceId: "job-3" },
        "idem-res-3"
      )
    ).rejects.toThrow(/Not enough available credits/);
  });

  it("handles concurrent credit reservations, concurrent finalize/refund races, and transaction rollback", async () => {
    const reg = await request(app).post(API_ROUTES.auth.register).send({
      name: "Race User",
      email: "race@example.com",
      password: "Password12345!",
      confirmPassword: "Password12345!",
      acceptTerms: true
    });
    const userId = reg.body.data.user.id as string;

    // 5 concurrent 30-credit reservations on 100-credit wallet: at most 3 succeed (90), 2 fail
    const results = await Promise.allSettled(
      [1, 2, 3, 4, 5].map((i) =>
        creditsService.reserveCredits(
          userId,
          30,
          { referenceType: "job", referenceId: `race-${i}` },
          `race-idem-${i}`
        )
      )
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled.length).toBe(3);
    expect(rejected.length).toBe(2);

    const wallet = await creditsService.getWallet(userId);
    expect(wallet.availableCredits).toBe(10);
    expect(wallet.reservedCredits).toBe(90);

    // Concurrent finalize vs refund on the same reservation: only one wins
    const targetResId = fulfilled[0]!.value.reservation.id;
    const raceOutcome = await Promise.allSettled([
      creditsService.finalizeReservation(targetResId),
      creditsService.refundReservation(targetResId)
    ]);
    expect(raceOutcome.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(raceOutcome.filter((r) => r.status === "rejected")).toHaveLength(1);

    // Transaction rollback leaves zero partial updates
    const countBefore = await CreditLedgerModel.countDocuments({ userId });
    await expect(
      withMongoTransaction(async (session) => {
        await creditsService.grantCredits(
          userId,
          50,
          {
            bucket: "promo",
            type: "PROMOTIONAL_GRANT",
            referenceType: "system",
            referenceId: "rollback-test",
            description: "Should roll back"
          },
          "rollback-idem-1",
          session
        );
        throw new Error("force_tx_abort");
      })
    ).rejects.toThrow("force_tx_abort");

    const countAfter = await CreditLedgerModel.countDocuments({ userId });
    expect(countAfter).toBe(countBefore);
  });

  it("consumes expiring plan credits before promo credits and records expiration in ledger", async () => {
    const reg = await request(app).post(API_ROUTES.auth.register).send({
      name: "Expiry User",
      email: "expiry@example.com",
      password: "Password12345!",
      confirmPassword: "Password12345!",
      acceptTerms: true
    });
    const userId = reg.body.data.user.id as string;

    // Grant 40 non-expiring promo credits (total: 100 plan + 40 promo = 140)
    await creditsService.grantCredits(
      userId,
      40,
      {
        bucket: "promo",
        type: "PROMOTIONAL_GRANT",
        referenceType: "system",
        referenceId: "promo-1",
        description: "Promo bonus"
      },
      "promo-grant-1"
    );

    // Set plan expiration in the future, reserve 110 -> consumes all 100 plan + 10 promo
    await CreditWalletModel.updateOne(
      { userId },
      { $set: { planCreditsExpiresAt: new Date(Date.now() + 86_400_000) } }
    );
    const res = await creditsService.reserveCredits(
      userId,
      110,
      { referenceType: "job", referenceId: "job-exp" },
      "exp-res-1"
    );
    expect(res.wallet.planCredits).toBe(0);
    expect(res.wallet.promoCredits).toBe(30);
    await creditsService.finalizeReservation(res.reservation.id);

    // Grant 20 expired plan credits and verify lazy expiration records EXPIRATION in ledger
    await CreditWalletModel.updateOne(
      { userId },
      {
        $set: {
          planCredits: 20,
          availableCredits: 50,
          planCreditsExpiresAt: new Date(Date.now() - 60_000)
        }
      }
    );
    const walletAfterExpiry = await creditsService.getWallet(userId);
    expect(walletAfterExpiry.planCredits).toBe(0);
    expect(walletAfterExpiry.availableCredits).toBe(30);

    const expEntries = await CreditLedgerModel.find({ userId, type: "EXPIRATION" });
    expect(expEntries).toHaveLength(1);
    expect(expEntries[0]?.amount).toBe(-20);
  });

  it("enforces admin MFA on credit adjustments, prevents negative balance, and logs audit trail", async () => {
    const reg = await request(app).post(API_ROUTES.auth.register).send({
      name: "Target User",
      email: "target@example.com",
      password: "Password12345!",
      confirmPassword: "Password12345!",
      acceptTerms: true
    });
    const targetUserId = reg.body.data.user.id as string;

    const adminHash = await hashPassword("AdminPass12345!", {
      memoryCost: 16384,
      timeCost: 2,
      parallelism: 1
    });
    await UserModel.create({
      name: "Admin",
      email: "admin3@example.com",
      emailNormalized: "admin3@example.com",
      passwordHash: adminHash,
      role: "admin",
      status: "active",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date()
    });

    const aLogin = await request(app).post(API_ROUTES.auth.login).send({
      email: "admin3@example.com",
      password: "AdminPass12345!"
    });
    const preMfaCookies = extractCookies(aLogin.headers["set-cookie"]);

    // Blocked before MFA
    const preMfaAdj = await request(app)
      .post(API_ROUTES.admin.creditsAdjust)
      .set("Cookie", cookieHeader(preMfaCookies))
      .set("X-CSRF-Token", preMfaCookies.xzy_csrf!)
      .send({
        userId: targetUserId,
        amount: 50,
        bucket: "promo",
        reason: "Support goodwill",
        idempotencyKey: "adj-pre-mfa"
      });
    expect(preMfaAdj.status).toBe(403);
    expect(preMfaAdj.body.error.code).toBe("MFA_REQUIRED");

    // Enroll & verify admin MFA
    await request(app)
      .post(API_ROUTES.auth.mfaEnroll)
      .set("Cookie", cookieHeader(preMfaCookies))
      .set("X-CSRF-Token", preMfaCookies.xzy_csrf!);
    const adminDoc = await UserModel.findOne({ emailNormalized: "admin3@example.com" }).select(
      "+mfa.secretEncrypted"
    );
    const base32 = decryptSecret(adminDoc!.mfa.secretEncrypted!, TEST_MFA_KEY);
    const totp = new OTPAuth.TOTP({
      issuer: "xzy.ai",
      label: "admin3@example.com",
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
    const adminCookies = extractCookies(mfaRes.headers["set-cookie"]);

    // Valid adjustment (+50)
    const adjOk = await request(app)
      .post(API_ROUTES.admin.creditsAdjust)
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({
        userId: targetUserId,
        amount: 50,
        bucket: "promo",
        reason: "Support goodwill",
        idempotencyKey: "adj-test-001"
      });
    expect(adjOk.status).toBe(200);
    expect(adjOk.body.data.wallet.availableCredits).toBe(150);

    // Replay same idempotencyKey -> no double credit
    const adjReplay = await request(app)
      .post(API_ROUTES.admin.creditsAdjust)
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({
        userId: targetUserId,
        amount: 50,
        bucket: "promo",
        reason: "Support goodwill",
        idempotencyKey: "adj-test-001"
      });
    expect(adjReplay.status).toBe(200);
    expect(adjReplay.body.data.wallet.availableCredits).toBe(150);

    // Negative balance rejected
    const negRes = await request(app)
      .post(API_ROUTES.admin.creditsAdjust)
      .set("Cookie", cookieHeader(adminCookies))
      .set("X-CSRF-Token", adminCookies.xzy_csrf!)
      .send({
        userId: targetUserId,
        amount: -500,
        bucket: "promo",
        reason: "Invalid deduction",
        idempotencyKey: "adj-test-neg"
      });
    expect(negRes.status).toBe(400);

    // Audit log recorded
    const audits = await AuditLogModel.find({ action: "admin.credits.adjust" });
    expect(audits).toHaveLength(1);
    expect(audits[0]?.reason).toBe("Support goodwill");

    // Verify paid plan internal activation helper works for Phase 5
    const proPlan = await PlanModel.findOne({ slug: "pro" });
    const paidPlan = await plansService.activatePaidPlanFromPayment({
      userId: targetUserId,
      planId: proPlan!._id.toString(),
      paymentId: "pay-test-1"
    });
    expect(paidPlan.planSlug).toBe("pro");
    expect(paidPlan.expiresAt).toBeTruthy();
  });
});
