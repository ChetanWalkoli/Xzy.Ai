import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import {
  AuditLogModel,
  CreditGrantModel,
  CreditLedgerModel,
  CreditReservationModel,
  CreditWalletModel,
  CreditsService,
  PaymentModel,
  PlanModel,
  SessionModel,
  UserModel,
  UserPlanModel,
  WebhookEventModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import { API_ROUTES } from "@xzy/api-contracts";
import {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
  type RazorpayGateway,
  type RazorpayOrderCreateParams,
  type RazorpayOrderResponse,
  type RazorpayPaymentResponse
} from "@xzy/integrations";
import { createApp } from "../app.js";
import { createMemoryRateLimitStore } from "../middleware/rate-limit.js";
import { seedDefaultPlans } from "../scripts/seed-plans.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_adr014_test?replicaSet=rs0";
const TEST_MFA_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const TEST_KEY_ID = "rzp_test_adr014";
const TEST_KEY_SECRET = "rzp_test_adr014_secret";
const TEST_WEBHOOK_SECRET = "rzp_test_adr014_webhook";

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

function signCheckout(orderId: string, paymentId: string): string {
  return createHmac("sha256", TEST_KEY_SECRET).update(`${orderId}|${paymentId}`).digest("hex");
}

describe("ADR-014 Approved Policy: Supersede Paid Plans with Credit Preservation (Real MongoDB rs0)", () => {
  let app: ReturnType<typeof createApp>;
  let creditsService: CreditsService;
  let orderCounter = 0;
  let mockPaymentsById: Map<string, RazorpayPaymentResponse>;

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
      PaymentModel.deleteMany({}),
      WebhookEventModel.deleteMany({}),
      AuditLogModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await Promise.all([
      UserModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditGrantModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      CreditReservationModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      WebhookEventModel.deleteMany({}),
      AuditLogModel.deleteMany({})
    ]);
    await seedDefaultPlans();

    creditsService = new CreditsService({ creditRolloverEnabled: false });
    orderCounter = 0;
    mockPaymentsById = new Map();

    const mockRazorpay: RazorpayGateway = {
      isConfigured: () => true,
      isWebhookConfigured: () => true,
      getKeyId: () => TEST_KEY_ID,
      createOrder: async (params: RazorpayOrderCreateParams): Promise<RazorpayOrderResponse> => {
        orderCounter += 1;
        return {
          id: `order_adr014_${orderCounter}`,
          amount: params.amountInPaise,
          currency: params.currency,
          receipt: params.receipt,
          status: "created"
        };
      },
      fetchPayment: async (paymentId: string): Promise<RazorpayPaymentResponse> => {
        const found = mockPaymentsById.get(paymentId);
        if (!found) throw new Error(`Payment not found: ${paymentId}`);
        return found;
      },
      verifyCheckoutSignature: ({ orderId, paymentId, signature }) =>
        verifyRazorpayCheckoutSignature({
          orderId,
          paymentId,
          signature,
          keySecret: TEST_KEY_SECRET
        }),
      verifyWebhookSignature: (rawBody, signature) =>
        verifyRazorpayWebhookSignature({
          rawBody,
          signature,
          webhookSecret: TEST_WEBHOOK_SECRET
        })
    };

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
      razorpay: mockRazorpay,
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });
  });

  async function registerVerifiedUser(email = "adr014@example.com") {
    await request(app)
      .post(API_ROUTES.auth.register)
      .set("Origin", "http://localhost:5173")
      .send({
        name: "ADR014 Tester",
        email,
        password: "StrongPassword123!",
        confirmPassword: "StrongPassword123!",
        acceptTerms: true
      });
    await UserModel.updateOne({ email }, { $set: { emailVerifiedAt: new Date() } });
    const loginRes = await request(app)
      .post(API_ROUTES.auth.login)
      .set("Origin", "http://localhost:5173")
      .send({ email, password: "StrongPassword123!" });
    const cookies = extractCookies(loginRes.headers["set-cookie"]);
    const user = await UserModel.findOne({ email }).lean();
    return { cookies, userId: user!._id.toString() };
  }

  async function purchasePlan(
    cookies: Record<string, string>,
    planId: string,
    priceInPaise: number,
    currency: string,
    paymentId: string
  ) {
    const orderRes = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId });
    expect(orderRes.status).toBe(201);
    const { razorpayOrderId, payment } = orderRes.body.data;

    mockPaymentsById.set(paymentId, {
      id: paymentId,
      order_id: razorpayOrderId,
      amount: priceInPaise,
      currency,
      status: "captured",
      captured: true,
      amount_refunded: 0
    });

    const verifyRes = await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({
        razorpay_order_id: razorpayOrderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signCheckout(razorpayOrderId, paymentId)
      });
    expect(verifyRes.status).toBe(200);
    return payment.id as string;
  }

  it("supersedes previous paid plan, preserves unused credits with original expiry, and consumes FEFO", async () => {
    const { cookies, userId } = await registerVerifiedUser();
    const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();
    const bizPlan = await PlanModel.findOne({ slug: "business" }).lean();

    // Spend initial 100 free-plan credits first so wallet starts clean for paid plan assertions
    const freeSpend = await creditsService.reserveCredits(
      userId,
      100,
      { referenceType: "job", referenceId: "clear-free" },
      "clear-free-1"
    );
    await creditsService.finalizeReservation(freeSpend.reservation.id);

    // 1. Purchase first paid plan (Pro = 1000 credits)
    const payment1Id = await purchasePlan(
      cookies,
      proPlan!._id.toString(),
      proPlan!.priceInPaise,
      proPlan!.currency,
      "pay_pro_1"
    );

    const firstPlanDoc = await UserPlanModel.findOne({
      userId,
      planSlug: "pro",
      status: "active"
    }).lean();
    expect(firstPlanDoc).toBeTruthy();
    const firstPlanExpiry = firstPlanDoc!.expiresAt!.getTime();

    // Spend 300 credits from Pro grant -> 700 left
    const spend300 = await creditsService.reserveCredits(
      userId,
      300,
      { referenceType: "job", referenceId: "job-spend-300" },
      "spend-300"
    );
    await creditsService.finalizeReservation(spend300.reservation.id);
    expect((await creditsService.getWallet(userId)).availableCredits).toBe(700);

    // Move first grant's expiresAt slightly earlier (e.g., 15 days from now) to verify distinct expiry & FEFO
    const earlierExpiry = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);
    await CreditGrantModel.updateOne(
      { userId, idempotencyKey: `paid-plan-grant:${payment1Id}` },
      { $set: { expiresAt: earlierExpiry } }
    );

    // 2. Purchase second paid plan (Business = 5000 credits) before first expires
    const payment2Id = await purchasePlan(
      cookies,
      bizPlan!._id.toString(),
      bizPlan!.priceInPaise,
      bizPlan!.currency,
      "pay_biz_2"
    );

    // Verify UserPlan supersession & invariants
    const activePlans = await UserPlanModel.find({ userId, status: "active" }).lean();
    expect(activePlans).toHaveLength(1);
    expect(activePlans[0]!.planSlug).toBe("business");

    const supersededPro = await UserPlanModel.findById(firstPlanDoc!._id).lean();
    expect(supersededPro?.status).toBe("superseded");
    expect(supersededPro?.expiresAt?.getTime()).toBe(firstPlanExpiry);

    // Verify separate credit grants with independent expiry dates
    const grant1 = await CreditGrantModel.findOne({
      userId,
      idempotencyKey: `paid-plan-grant:${payment1Id}`
    }).lean();
    const grant2 = await CreditGrantModel.findOne({
      userId,
      idempotencyKey: `paid-plan-grant:${payment2Id}`
    }).lean();
    expect(grant1?.remainingAmount).toBe(700);
    expect(grant1?.expiresAt?.getTime()).toBe(earlierExpiry.getTime());
    expect(grant2?.remainingAmount).toBe(5000);
    expect(grant2?.expiresAt?.getTime()).toBeGreaterThan(earlierExpiry.getTime());

    const walletAfterBuy = await creditsService.getWallet(userId);
    expect(walletAfterBuy.availableCredits).toBe(5700);

    // 3. FEFO consumption: spend 800 -> must consume all 700 of superseded grant1 first, then 100 of grant2
    const spend800 = await creditsService.reserveCredits(
      userId,
      800,
      { referenceType: "job", referenceId: "job-fefo-800" },
      "spend-fefo-800"
    );
    await creditsService.finalizeReservation(spend800.reservation.id);

    const g1After = await CreditGrantModel.findById(grant1!._id).lean();
    const g2After = await CreditGrantModel.findById(grant2!._id).lean();
    expect(g1After?.remainingAmount).toBe(0);
    expect(g1After?.status).toBe("DEPLETED");
    expect(g2After?.remainingAmount).toBe(4900);
    expect(g2After?.status).toBe("ACTIVE");
  });

  it("handles deterministic FEFO tie-breaking, partial grant expiration without duplicate ledger entries, and multi-grant reservation/refund", async () => {
    const { userId } = await registerVerifiedUser("fefo-exp@example.com");

    // Clear initial 100 free credits
    const clear = await creditsService.reserveCredits(
      userId,
      100,
      { referenceType: "job", referenceId: "clear" },
      "clear-1"
    );
    await creditsService.finalizeReservation(clear.reservation.id);

    const sameExpiry = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    const laterExpiry = new Date(Date.now() + 25 * 24 * 60 * 60 * 1000);

    await creditsService.grantCredits(
      userId,
      200,
      {
        bucket: "plan",
        type: "PLAN_GRANT",
        referenceType: "payment",
        referenceId: "p-tie-1",
        description: "Tie grant 1",
        expiresAt: sameExpiry
      },
      "paid-plan-grant:p-tie-1"
    );
    await creditsService.grantCredits(
      userId,
      300,
      {
        bucket: "plan",
        type: "PLAN_GRANT",
        referenceType: "payment",
        referenceId: "p-tie-2",
        description: "Tie grant 2",
        expiresAt: sameExpiry
      },
      "paid-plan-grant:p-tie-2"
    );
    await creditsService.grantCredits(
      userId,
      500,
      {
        bucket: "plan",
        type: "PLAN_GRANT",
        referenceType: "payment",
        referenceId: "p-later-3",
        description: "Later grant 3",
        expiresAt: laterExpiry
      },
      "paid-plan-grant:p-later-3"
    );

    // Reserve 350 spanning tie-grant 1 (200) + tie-grant 2 (150) -> then fail & refund
    const multiRes = await creditsService.reserveCredits(
      userId,
      350,
      { referenceType: "humanization", referenceId: "hum-multi" },
      "res-multi-1"
    );
    let g1 = await CreditGrantModel.findOne({ idempotencyKey: "paid-plan-grant:p-tie-1" }).lean();
    let g2 = await CreditGrantModel.findOne({ idempotencyKey: "paid-plan-grant:p-tie-2" }).lean();
    const g3 = await CreditGrantModel.findOne({ idempotencyKey: "paid-plan-grant:p-later-3" }).lean();
    expect(g1?.remainingAmount).toBe(0);
    expect(g1?.reservedAmount).toBe(200);
    expect(g2?.remainingAmount).toBe(150);
    expect(g2?.reservedAmount).toBe(150);
    expect(g3?.remainingAmount).toBe(500);

    // Refund & retry refund -> exact restoration, no duplicate restoration
    await creditsService.refundReservation(multiRes.reservation.id, "Provider error");
    await creditsService.refundReservation(multiRes.reservation.id, "Provider error");
    g1 = await CreditGrantModel.findById(g1!._id).lean();
    g2 = await CreditGrantModel.findById(g2!._id).lean();
    expect(g1?.remainingAmount).toBe(200);
    expect(g1?.reservedAmount).toBe(0);
    expect(g2?.remainingAmount).toBe(300);
    expect(g2?.reservedAmount).toBe(0);

    // Expire only tie-grant 1 (simulate its expiresAt passing while tie-grant 2 and later-grant 3 remain future)
    await CreditGrantModel.updateOne(
      { _id: g1!._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );

    const w1 = await creditsService.getWallet(userId);
    const w2 = await creditsService.getWallet(userId);
    expect(w1.availableCredits).toBe(800); // 300 + 500
    expect(w2.availableCredits).toBe(800);

    const expLedgers = await CreditLedgerModel.find({ userId, type: "EXPIRATION" }).lean();
    expect(expLedgers).toHaveLength(1);
    expect(expLedgers[0]!.amount).toBe(-200);

    const g1Expired = await CreditGrantModel.findById(g1!._id).lean();
    expect(g1Expired?.status).toBe("EXPIRED");
    expect(g1Expired?.expiredAmount).toBe(200);
  });

  it("rolls back supersession and credit grant cleanly on transaction failure and retries safely", async () => {
    const { cookies, userId } = await registerVerifiedUser("rollback-adr014@example.com");
    const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();
    const bizPlan = await PlanModel.findOne({ slug: "business" }).lean();

    await purchasePlan(
      cookies,
      proPlan!._id.toString(),
      proPlan!.priceInPaise,
      proPlan!.currency,
      "pay_rb_1"
    );

    const order2 = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId: bizPlan!._id.toString() });
    const ord2 = order2.body.data.razorpayOrderId;
    mockPaymentsById.set("pay_rb_2", {
      id: "pay_rb_2",
      order_id: ord2,
      amount: bizPlan!.priceInPaise,
      currency: bizPlan!.currency,
      status: "captured",
      captured: true,
      amount_refunded: 0
    });

    vi.spyOn(CreditGrantModel, "create").mockRejectedValueOnce(new Error("Simulated grant failure"));

    const failVerify = await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({
        razorpay_order_id: ord2,
        razorpay_payment_id: "pay_rb_2",
        razorpay_signature: signCheckout(ord2, "pay_rb_2")
      });
    expect(failVerify.status).toBe(500);

    // Old Pro plan must STILL be active (rollback restored supersession), no Business plan created
    const activeAfterFail = await UserPlanModel.find({ userId, status: "active" }).lean();
    expect(activeAfterFail).toHaveLength(1);
    expect(activeAfterFail[0]!.planSlug).toBe("pro");
    expect((await creditsService.getWallet(userId)).availableCredits).toBe(1100);

    // Retry succeeds cleanly
    const retryVerify = await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({
        razorpay_order_id: ord2,
        razorpay_payment_id: "pay_rb_2",
        razorpay_signature: signCheckout(ord2, "pay_rb_2")
      });
    expect(retryVerify.status).toBe(200);
    const activeAfterRetry = await UserPlanModel.find({ userId, status: "active" }).lean();
    expect(activeAfterRetry).toHaveLength(1);
    expect(activeAfterRetry[0]!.planSlug).toBe("business");
    expect((await creditsService.getWallet(userId)).availableCredits).toBe(6100);
  });
});
