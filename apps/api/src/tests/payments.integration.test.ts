import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import * as OTPAuth from "otpauth";
import {
  AuditLogModel,
  CreditGrantModel,
  CreditLedgerModel,
  CreditReservationModel,
  CreditWalletModel,
  NotificationDedupeModel,
  NotificationModel,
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
import { decryptSecret } from "../utils/crypto.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_phase5_test?replicaSet=rs0";
const TEST_MFA_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const TEST_KEY_ID = "rzp_test_1234567890";
const TEST_KEY_SECRET = "rzp_test_secret_1234567890";
const TEST_WEBHOOK_SECRET = "rzp_test_webhook_secret_1234567890";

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

function signWebhook(rawBody: Buffer | string): string {
  return createHmac("sha256", TEST_WEBHOOK_SECRET).update(rawBody).digest("hex");
}

describe("Phase 5 Razorpay Payments & Fulfillment (Real MongoDB rs0)", () => {
  let app: ReturnType<typeof createApp>;
  let orderCounter = 0;
  let mockPaymentsById: Map<string, RazorpayPaymentResponse>;
  let mockRazorpay: RazorpayGateway;
  let capturedEmails: Array<{ type: string; to: string; subject?: string }>;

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
      NotificationModel.deleteMany({}),
      NotificationDedupeModel.deleteMany({}),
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
      NotificationModel.deleteMany({}),
      NotificationDedupeModel.deleteMany({}),
      AuditLogModel.deleteMany({})
    ]);
    await seedDefaultPlans();

    orderCounter = 0;
    mockPaymentsById = new Map();
    capturedEmails = [];

    mockRazorpay = {
      isConfigured: () => true,
      isWebhookConfigured: () => true,
      getKeyId: () => TEST_KEY_ID,
      createOrder: async (params: RazorpayOrderCreateParams): Promise<RazorpayOrderResponse> => {
        orderCounter += 1;
        return {
          id: `order_mock_${orderCounter}`,
          amount: params.amountInPaise,
          currency: params.currency,
          receipt: params.receipt,
          status: "created"
        };
      },
      fetchPayment: async (paymentId: string): Promise<RazorpayPaymentResponse> => {
        const found = mockPaymentsById.get(paymentId);
        if (!found) {
          throw new Error(`Mock Razorpay payment not found: ${paymentId}`);
        }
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
      enqueueEmail: async (payload) => {
        capturedEmails.push({
          type: payload.type,
          to: payload.to,
          subject: "subject" in payload ? payload.subject : undefined
        });
      },
      razorpay: mockRazorpay,
      healthDeps: {
        checkDb: async () => true,
        checkRedis: async () => true
      }
    });
  });

  async function registerAndLoginUser(email = "payer@example.com") {
    const regRes = await request(app)
      .post(API_ROUTES.auth.register)
      .set("Origin", "http://localhost:5173")
      .send({
        name: "Test Payer",
        email,
        password: "StrongPassword123!",
        confirmPassword: "StrongPassword123!",
        acceptTerms: true
      });
    expect(regRes.status).toBe(201);

    await UserModel.updateOne({ email }, { $set: { emailVerifiedAt: new Date() } });

    const loginRes = await request(app)
      .post(API_ROUTES.auth.login)
      .set("Origin", "http://localhost:5173")
      .send({ email, password: "StrongPassword123!" });
    expect(loginRes.status).toBe(200);

    const cookies = extractCookies(loginRes.headers["set-cookie"]);
    const user = await UserModel.findOne({ email }).lean();
    return { cookies, userId: String(user!._id) };
  }

  async function createAdminAndLogin() {
    await request(app)
      .post(API_ROUTES.auth.register)
      .set("Origin", "http://localhost:5173")
      .send({
        name: "Admin User",
        email: "admin@example.com",
        password: "AdminStrong123!",
        confirmPassword: "AdminStrong123!",
        acceptTerms: true
      });
    await UserModel.updateOne(
      { email: "admin@example.com" },
      { $set: { role: "admin", emailVerifiedAt: new Date() } }
    );

    const loginRes = await request(app)
      .post(API_ROUTES.auth.login)
      .set("Origin", "http://localhost:5173")
      .send({ email: "admin@example.com", password: "AdminStrong123!" });
    expect(loginRes.status).toBe(200);
    const cookies = extractCookies(loginRes.headers["set-cookie"]);

    const enrollRes = await request(app)
      .post(API_ROUTES.auth.mfaEnroll)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({});
    expect(enrollRes.status).toBe(200);

    const admin = await UserModel.findOne({ email: "admin@example.com" })
      .select("+mfa.secretEncrypted")
      .lean();
    const secretBase32 = decryptSecret(admin!.mfa.secretEncrypted!, TEST_MFA_KEY);
    const totp = new OTPAuth.TOTP({
      issuer: "xzy.ai",
      label: "admin@example.com",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretBase32)
    });

    const confirmRes = await request(app)
      .post(API_ROUTES.auth.mfaVerifyEnrollment)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ code: totp.generate() });
    expect(confirmRes.status).toBe(200);

    return { cookies: { ...cookies, ...extractCookies(confirmRes.headers["set-cookie"]) } };
  }

  it("creates an order for a paid plan, enforces idempotency, and rejects free/invalid plans", async () => {
    const { cookies } = await registerAndLoginUser();
    const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();
    const freePlan = await PlanModel.findOne({ slug: "free" }).lean();
    expect(proPlan).toBeTruthy();
    expect(freePlan).toBeTruthy();

    // Free plan rejected for Razorpay order
    const freeRes = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId: String(freePlan!._id) });
    expect(freeRes.status).toBe(400);

    // Invalid plan rejected
    const badRes = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId: "507f1f77bcf86cd799439011" });
    expect(badRes.status).toBe(404);

    // Valid order creation with Idempotency-Key
    const orderRes1 = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .set("Idempotency-Key", "idem-order-1")
      .send({ planId: String(proPlan!._id) });
    expect(orderRes1.status).toBe(201);
    expect(orderRes1.body.data.razorpayOrderId).toBe("order_mock_1");
    expect(orderRes1.body.data.amountInPaise).toBe(proPlan!.priceInPaise);
    expect(orderRes1.body.data.currency).toBe(proPlan!.currency);
    expect(orderRes1.body.data.payment.status).toBe("PENDING");

    // Duplicate Idempotency-Key returns same order without calling Razorpay again
    const orderRes2 = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .set("Idempotency-Key", "idem-order-1")
      .send({ planId: String(proPlan!._id) });
    expect(orderRes2.status).toBe(201);
    expect(orderRes2.body.data.payment.id).toBe(orderRes1.body.data.payment.id);
    expect(orderRes2.body.data.razorpayOrderId).toBe("order_mock_1");
    expect(orderCounter).toBe(1);
  });

  it("verifies checkout signature, fetches payment from Razorpay, and fulfills plan + credits atomically", async () => {
    const { cookies, userId } = await registerAndLoginUser();
    const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();

    const orderRes = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId: String(proPlan!._id) });
    const { razorpayOrderId, payment } = orderRes.body.data;

    // Invalid signature rejected
    const badSigRes = await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({
        razorpay_order_id: razorpayOrderId,
        razorpay_payment_id: "pay_mock_1",
        razorpay_signature: "0".repeat(64)
      });
    expect(badSigRes.status).toBe(400);

    // Wrong user cannot verify or view payment
    const otherUser = await registerAndLoginUser("other@example.com");
    const wrongUserRes = await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(otherUser.cookies))
      .set("x-csrf-token", otherUser.cookies.xzy_csrf!)
      .send({
        razorpay_order_id: razorpayOrderId,
        razorpay_payment_id: "pay_mock_1",
        razorpay_signature: signCheckout(razorpayOrderId, "pay_mock_1")
      });
    expect(wrongUserRes.status).toBe(404);

    const wrongViewRes = await request(app)
      .get(API_ROUTES.payments.byId(payment.id))
      .set("Cookie", cookieHeader(otherUser.cookies));
    expect(wrongViewRes.status).toBe(404);

    // Mock Razorpay payment as captured
    mockPaymentsById.set("pay_mock_1", {
      id: "pay_mock_1",
      order_id: razorpayOrderId,
      amount: proPlan!.priceInPaise,
      currency: proPlan!.currency,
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
        razorpay_payment_id: "pay_mock_1",
        razorpay_signature: signCheckout(razorpayOrderId, "pay_mock_1")
      });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.fulfilled).toBe(true);
    expect(verifyRes.body.data.payment.status).toBe("CAPTURED");
    expect(verifyRes.body.data.payment.checkoutSignatureVerified).toBe(true);

    // Wallet, ledger, active plan, audit log verified (100 free + pro credits)
    const wallet = await CreditWalletModel.findOne({ userId }).lean();
    expect(wallet?.availableCredits).toBe(100 + proPlan!.credits);

    const activePlans = await UserPlanModel.find({ userId, status: "active" }).lean();
    expect(activePlans).toHaveLength(1);
    expect(String(activePlans[0]!.planId)).toBe(String(proPlan!._id));

    const ledgerEntries = await CreditLedgerModel.find({ userId, type: "PLAN_GRANT" }).lean();
    expect(ledgerEntries).toHaveLength(2);
    expect(ledgerEntries.some((e) => e.amount === proPlan!.credits)).toBe(true);

    const auditLogs = await AuditLogModel.find({ action: "payment.fulfilled" }).lean();
    expect(auditLogs).toHaveLength(1);

    // Repeat verification is idempotent — no duplicate credits
    const repeatRes = await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({
        razorpay_order_id: razorpayOrderId,
        razorpay_payment_id: "pay_mock_1",
        razorpay_signature: signCheckout(razorpayOrderId, "pay_mock_1")
      });
    expect(repeatRes.status).toBe(200);
    const walletAfter = await CreditWalletModel.findOne({ userId }).lean();
    expect(walletAfter?.availableCredits).toBe(100 + proPlan!.credits);
    const ledgerAfter = await CreditLedgerModel.find({ userId, type: "PLAN_GRANT" }).lean();
    expect(ledgerAfter).toHaveLength(2);
  });

  it("handles raw-body webhook signature verification, deduplication, and webhook-before-checkout ordering", async () => {
    const { cookies, userId } = await registerAndLoginUser();
    const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();

    const orderRes = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId: String(proPlan!._id) });
    const { razorpayOrderId } = orderRes.body.data;

    const webhookPayload = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_wh_1",
            order_id: razorpayOrderId,
            amount: proPlan!.priceInPaise,
            currency: proPlan!.currency,
            status: "captured",
            captured: true,
            amount_refunded: 0
          }
        }
      }
    });

    // Invalid webhook signature rejected
    const badWhRes = await request(app)
      .post(API_ROUTES.payments.webhook)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", "bad_signature")
      .set("x-razorpay-event-id", "evt_bad_1")
      .send(webhookPayload);
    expect(badWhRes.status).toBe(400);

    // Valid webhook arrives BEFORE frontend checkout verification
    const validSig = signWebhook(Buffer.from(webhookPayload, "utf8"));
    const whRes1 = await request(app)
      .post(API_ROUTES.payments.webhook)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", validSig)
      .set("x-razorpay-event-id", "evt_cap_1")
      .send(webhookPayload);
    expect(whRes1.status).toBe(200);
    expect(Boolean(whRes1.body.data.duplicate)).toBe(false);

    // Duplicate webhook with same event ID
    const whRes2 = await request(app)
      .post(API_ROUTES.payments.webhook)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", validSig)
      .set("x-razorpay-event-id", "evt_cap_1")
      .send(webhookPayload);
    expect(whRes2.status).toBe(200);
    expect(whRes2.body.data.duplicate).toBe(true);

    // Frontend checkout verification arrives AFTER webhook
    mockPaymentsById.set("pay_wh_1", {
      id: "pay_wh_1",
      order_id: razorpayOrderId,
      amount: proPlan!.priceInPaise,
      currency: proPlan!.currency,
      status: "captured",
      captured: true,
      amount_refunded: 0
    });
    const verifyAfterRes = await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({
        razorpay_order_id: razorpayOrderId,
        razorpay_payment_id: "pay_wh_1",
        razorpay_signature: signCheckout(razorpayOrderId, "pay_wh_1")
      });
    expect(verifyAfterRes.status).toBe(200);
    expect(verifyAfterRes.body.data.payment.status).toBe("CAPTURED");

    // Still only 1 paid credit grant & 2 total PLAN_GRANT ledger entries (free + pro)
    const wallet = await CreditWalletModel.findOne({ userId }).lean();
    expect(wallet?.availableCredits).toBe(100 + proPlan!.credits);
    const ledger = await CreditLedgerModel.find({ userId, type: "PLAN_GRANT" }).lean();
    expect(ledger).toHaveLength(2);
  });

  it("never grants credits for authorized-only, failed, or amount-mismatched payments", async () => {
    const { cookies, userId } = await registerAndLoginUser();
    const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();

    // 1) Authorized but uncaptured
    const order1 = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId: String(proPlan!._id) });
    const ord1 = order1.body.data.razorpayOrderId;

    mockPaymentsById.set("pay_auth_only", {
      id: "pay_auth_only",
      order_id: ord1,
      amount: proPlan!.priceInPaise,
      currency: proPlan!.currency,
      status: "authorized",
      captured: false,
      amount_refunded: 0
    });
    const verifyAuthRes = await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({
        razorpay_order_id: ord1,
        razorpay_payment_id: "pay_auth_only",
        razorpay_signature: signCheckout(ord1, "pay_auth_only")
      });
    expect(verifyAuthRes.status).toBe(409);
    const authPaymentDoc = await PaymentModel.findOne({ razorpayOrderId: ord1 }).lean();
    expect(authPaymentDoc?.status).toBe("AUTHORIZED");

    // 2) Failed payment webhook
    const order2 = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId: String(proPlan!._id) });
    const ord2 = order2.body.data.razorpayOrderId;
    const failBody = JSON.stringify({
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_failed_1",
            order_id: ord2,
            amount: proPlan!.priceInPaise,
            currency: proPlan!.currency,
            status: "failed",
            captured: false,
            amount_refunded: 0,
            error_code: "BAD_REQUEST_ERROR",
            error_description: "Payment declined"
          }
        }
      }
    });
    const failRes = await request(app)
      .post(API_ROUTES.payments.webhook)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(failBody))
      .set("x-razorpay-event-id", "evt_fail_1")
      .send(failBody);
    expect(failRes.status).toBe(200);
    const failedDoc = await PaymentModel.findOne({ razorpayOrderId: ord2 }).lean();
    expect(failedDoc?.status).toBe("FAILED");
    expect(failedDoc?.failureCode).toBe("BAD_REQUEST_ERROR");

    // 3) Amount mismatch rejected
    const order3 = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId: String(proPlan!._id) });
    const ord3 = order3.body.data.razorpayOrderId;
    mockPaymentsById.set("pay_mismatch", {
      id: "pay_mismatch",
      order_id: ord3,
      amount: 100, // mismatched!
      currency: proPlan!.currency,
      status: "captured",
      captured: true,
      amount_refunded: 0
    });
    const mismatchRes = await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({
        razorpay_order_id: ord3,
        razorpay_payment_id: "pay_mismatch",
        razorpay_signature: signCheckout(ord3, "pay_mismatch")
      });
    expect(mismatchRes.status).toBe(409);

    const wallet = await CreditWalletModel.findOne({ userId }).lean();
    expect(wallet?.availableCredits).toBe(100);
    const activePlans = await UserPlanModel.find({ userId, status: "active" }).lean();
    expect(activePlans).toHaveLength(1);
    expect(activePlans[0]!.planSlug).toBe("free");
  });

  it("rolls back payment status cleanly if fulfillment fails mid-transaction", async () => {
    const { cookies, userId } = await registerAndLoginUser();
    const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();

    const orderRes = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId: String(proPlan!._id) });
    const { razorpayOrderId } = orderRes.body.data;

    mockPaymentsById.set("pay_rollback", {
      id: "pay_rollback",
      order_id: razorpayOrderId,
      amount: proPlan!.priceInPaise,
      currency: proPlan!.currency,
      status: "captured",
      captured: true,
      amount_refunded: 0
    });

    // Force CreditLedgerModel.create to throw inside the transaction
    vi.spyOn(CreditLedgerModel, "create").mockRejectedValueOnce(new Error("Simulated ledger failure"));

    const verifyRes = await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({
        razorpay_order_id: razorpayOrderId,
        razorpay_payment_id: "pay_rollback",
        razorpay_signature: signCheckout(razorpayOrderId, "pay_rollback")
      });
    expect(verifyRes.status).toBe(500);

    // Payment must remain PENDING (not CAPTURED), and only initial free plan/wallet remain
    const paymentDoc = await PaymentModel.findOne({ razorpayOrderId }).lean();
    expect(paymentDoc?.status).toBe("PENDING");
    const activePlans = await UserPlanModel.find({ userId, status: "active" }).lean();
    expect(activePlans).toHaveLength(1);
    expect(activePlans[0]!.planSlug).toBe("free");
    const wallet = await CreditWalletModel.findOne({ userId }).lean();
    expect(wallet?.availableCredits).toBe(100);
  });

  it("handles partial and full refund webhooks while preserving immutable ledger and exposes admin audit routes with MFA", async () => {
    const { cookies, userId } = await registerAndLoginUser();
    const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();

    const orderRes = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId: String(proPlan!._id) });
    const { razorpayOrderId, payment } = orderRes.body.data;

    mockPaymentsById.set("pay_ref_1", {
      id: "pay_ref_1",
      order_id: razorpayOrderId,
      amount: proPlan!.priceInPaise,
      currency: proPlan!.currency,
      status: "captured",
      captured: true,
      amount_refunded: 0
    });

    await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({
        razorpay_order_id: razorpayOrderId,
        razorpay_payment_id: "pay_ref_1",
        razorpay_signature: signCheckout(razorpayOrderId, "pay_ref_1")
      });

    // Partial refund
    const partialAmount = Math.floor(proPlan!.priceInPaise / 2);
    const partialBody = JSON.stringify({
      event: "refund.processed",
      payload: {
        payment: {
          entity: {
            id: "pay_ref_1",
            order_id: razorpayOrderId,
            amount: proPlan!.priceInPaise,
            currency: proPlan!.currency,
            status: "captured",
            captured: true,
            amount_refunded: partialAmount
          }
        },
        refund: {
          entity: {
            id: "rfnd_part_1",
            payment_id: "pay_ref_1",
            amount: partialAmount
          }
        }
      }
    });
    const partialRes = await request(app)
      .post(API_ROUTES.payments.webhook)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(partialBody))
      .set("x-razorpay-event-id", "evt_rfnd_1")
      .send(partialBody);
    expect(partialRes.status).toBe(200);

    let payDoc = await PaymentModel.findById(payment.id).lean();
    expect(payDoc?.status).toBe("PARTIALLY_REFUNDED");
    expect(payDoc?.refundedAmountInPaise).toBe(partialAmount);
    expect(payDoc?.refundIds).toContain("rfnd_part_1");

    // Full refund
    const fullBody = JSON.stringify({
      event: "refund.processed",
      payload: {
        payment: {
          entity: {
            id: "pay_ref_1",
            order_id: razorpayOrderId,
            amount: proPlan!.priceInPaise,
            currency: proPlan!.currency,
            status: "refunded",
            captured: true,
            amount_refunded: proPlan!.priceInPaise
          }
        },
        refund: {
          entity: {
            id: "rfnd_full_2",
            payment_id: "pay_ref_1",
            amount: proPlan!.priceInPaise - partialAmount
          }
        }
      }
    });
    const fullRes = await request(app)
      .post(API_ROUTES.payments.webhook)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(fullBody))
      .set("x-razorpay-event-id", "evt_rfnd_2")
      .send(fullBody);
    expect(fullRes.status).toBe(200);

    payDoc = await PaymentModel.findById(payment.id).lean();
    expect(payDoc?.status).toBe("REFUNDED");
    expect(payDoc?.refundedAmountInPaise).toBe(proPlan!.priceInPaise);

    // Ledger remains intact (no silent deletion: free grant + pro grant)
    const ledgerCount = await CreditLedgerModel.countDocuments({ userId });
    expect(ledgerCount).toBe(2);

    // User payment history
    const historyRes = await request(app)
      .get(API_ROUTES.payments.history)
      .set("Cookie", cookieHeader(cookies));
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data.payments).toHaveLength(1);
    expect(historyRes.body.data.payments[0].status).toBe("REFUNDED");

    // Ordinary user cannot access admin payment routes
    const userAdminRes = await request(app)
      .get(API_ROUTES.admin.payments)
      .set("Cookie", cookieHeader(cookies));
    expect(userAdminRes.status).toBe(403);

    // MFA-verified admin can inspect payments and webhook events
    const admin = await createAdminAndLogin();
    const adminPaymentsRes = await request(app)
      .get(API_ROUTES.admin.payments)
      .set("Cookie", cookieHeader(admin.cookies));
    expect(adminPaymentsRes.status).toBe(200);
    expect(adminPaymentsRes.body.data.payments).toHaveLength(1);

    const adminDetailRes = await request(app)
      .get(API_ROUTES.admin.paymentById(payment.id))
      .set("Cookie", cookieHeader(admin.cookies));
    expect(adminDetailRes.status).toBe(200);
    expect(adminDetailRes.body.data.payment.razorpayOrderId).toBe(razorpayOrderId);

    const adminWebhooksRes = await request(app)
      .get(API_ROUTES.admin.webhookEvents)
      .set("Cookie", cookieHeader(admin.cookies));
    expect(adminWebhooksRes.status).toBe(200);
    expect(adminWebhooksRes.body.data.events.length).toBeGreaterThanOrEqual(2);
  });

  it("supports /webhooks/razorpay, order.paid, out-of-order FAILED -> CAPTURED recovery, and payment status routes", async () => {
    const { cookies, userId } = await registerAndLoginUser("outoforder@example.com");
    const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();

    const orderRes = await request(app)
      .post(API_ROUTES.payments.orders)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({ planId: String(proPlan!._id) });
    expect(orderRes.status).toBe(201);
    const { razorpayOrderId, payment } = orderRes.body.data;

    // 1) Out-of-order payment.failed arrives first on /api/v1/webhooks/razorpay
    const failPayload = JSON.stringify({
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_ooo_1",
            order_id: razorpayOrderId,
            amount: proPlan!.priceInPaise,
            currency: proPlan!.currency,
            status: "failed",
            error_code: "GATEWAY_ERROR",
            error_description: "Temporary failure"
          }
        }
      }
    });
    const failRes = await request(app)
      .post(API_ROUTES.webhooks.razorpay)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(failPayload))
      .set("x-razorpay-event-id", "evt_ooo_fail_1")
      .send(failPayload);
    expect(failRes.status).toBe(200);

    // 2) Subsequent verified order.paid recovers and fulfills the payment
    const paidPayload = JSON.stringify({
      event: "order.paid",
      payload: {
        payment: {
          entity: {
            id: "pay_ooo_1",
            order_id: razorpayOrderId,
            amount: proPlan!.priceInPaise,
            currency: proPlan!.currency,
            status: "captured",
            captured: true
          }
        }
      }
    });
    const paidRes = await request(app)
      .post(API_ROUTES.webhooks.razorpay)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(paidPayload))
      .set("x-razorpay-event-id", "evt_ooo_paid_1")
      .send(paidPayload);
    expect(paidRes.status).toBe(200);

    // 3) Status & list routes reflect CAPTURED + FULFILLED
    const statusRes = await request(app)
      .get(API_ROUTES.payments.statusById(payment.id))
      .set("Cookie", cookieHeader(cookies));
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.status).toBe("CAPTURED");
    expect(statusRes.body.data.fulfillmentStatus).toBe("FULFILLED");

    const listRes = await request(app)
      .get(API_ROUTES.payments.list)
      .set("Cookie", cookieHeader(cookies));
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.payments).toHaveLength(1);

    const wallet = await CreditWalletModel.findOne({ userId }).lean();
    expect(wallet?.availableCredits).toBe(100 + proPlan!.credits);

    // 4) Out-of-order payment.authorized arriving AFTER CAPTURED must NOT downgrade status
    const lateAuthPayload = JSON.stringify({
      event: "payment.authorized",
      payload: {
        payment: {
          entity: {
            id: "pay_ooo_1",
            order_id: razorpayOrderId,
            amount: proPlan!.priceInPaise,
            currency: proPlan!.currency,
            status: "authorized"
          }
        }
      }
    });
    const lateAuthRes = await request(app)
      .post(API_ROUTES.webhooks.razorpay)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(lateAuthPayload))
      .set("x-razorpay-event-id", "evt_ooo_late_auth")
      .send(lateAuthPayload);
    expect(lateAuthRes.status).toBe(200);
    const afterLateAuth = await PaymentModel.findById(payment.id).lean();
    expect(afterLateAuth?.status).toBe("CAPTURED");

    // 5) Conflicting payment ID on already-fulfilled order must NOT re-fulfill or double-credit
    const conflictPayload = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_conflict_999",
            order_id: razorpayOrderId,
            amount: proPlan!.priceInPaise,
            currency: proPlan!.currency,
            status: "captured",
            captured: true
          }
        }
      }
    });
    const conflictRes = await request(app)
      .post(API_ROUTES.webhooks.razorpay)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(conflictPayload))
      .set("x-razorpay-event-id", "evt_ooo_conflict")
      .send(conflictPayload);
    expect(conflictRes.status).toBe(200);
    const walletAfterConflict = await CreditWalletModel.findOne({ userId }).lean();
    expect(walletAfterConflict?.availableCredits).toBe(100 + proPlan!.credits);

    // 6) EXPIRED order cannot be fulfilled via checkout verification
    const expiredOrder = await PaymentModel.create({
      userId,
      planId: proPlan!._id,
      internalOrderId: "ord_expired_test",
      razorpayOrderId: "order_expired_test",
      amountInPaise: proPlan!.priceInPaise,
      currency: proPlan!.currency,
      status: "EXPIRED",
      fulfillmentStatus: "NOT_STARTED",
      idempotencyKey: "idem-expired-test",
      planSnapshot: {
        slug: proPlan!.slug,
        name: proPlan!.name,
        priceInPaise: proPlan!.priceInPaise,
        currency: proPlan!.currency,
        credits: proPlan!.credits,
        durationDays: proPlan!.durationDays
      }
    });
    mockPaymentsById.set("pay_for_expired", {
      id: "pay_for_expired",
      order_id: expiredOrder.razorpayOrderId,
      amount: proPlan!.priceInPaise,
      currency: proPlan!.currency,
      status: "captured",
      captured: true,
      amount_refunded: 0
    });
    const expiredVerifyRes = await request(app)
      .post(API_ROUTES.payments.verify)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookies))
      .set("x-csrf-token", cookies.xzy_csrf!)
      .send({
        razorpay_order_id: expiredOrder.razorpayOrderId,
        razorpay_payment_id: "pay_for_expired",
        razorpay_signature: signCheckout(expiredOrder.razorpayOrderId, "pay_for_expired")
      });
    expect(expiredVerifyRes.status).toBe(409);
  });

  describe("Stage G (CODE-01 & CODE-02): Authorized notification & failed webhook retry handling", () => {
    it("CODE-01: payment.authorized never emits payment_failed notifications or emails and fulfills cleanly on subsequent capture", async () => {
      const { cookies, userId } = await registerAndLoginUser("auth.notif@example.com");
      const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();
      capturedEmails = [];

      // 1) Order authorized via webhook
      const order1Res = await request(app)
        .post(API_ROUTES.payments.orders)
        .set("Origin", "http://localhost:5173")
        .set("Cookie", cookieHeader(cookies))
        .set("x-csrf-token", cookies.xzy_csrf!)
        .send({ planId: String(proPlan!._id) });
      expect(order1Res.status).toBe(201);
      const ord1 = order1Res.body.data.razorpayOrderId;

      const authPayload = JSON.stringify({
        event: "payment.authorized",
        payload: {
          payment: {
            entity: {
              id: "pay_auth_notif_1",
              order_id: ord1,
              amount: proPlan!.priceInPaise,
              currency: proPlan!.currency,
              status: "authorized",
              captured: false
            }
          }
        }
      });
      const authWhRes = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", signWebhook(authPayload))
        .set("x-razorpay-event-id", "evt_auth_notif_1")
        .send(authPayload);
      expect(authWhRes.status).toBe(200);

      // Must transition to AUTHORIZED, grant zero paid credits/plans, and send ZERO failure notifications/emails
      const authPayment = await PaymentModel.findOne({ razorpayOrderId: ord1 }).lean();
      expect(authPayment?.status).toBe("AUTHORIZED");
      expect(authPayment?.fulfillmentStatus).toBe("NOT_STARTED");
      const walletAfterAuth = await CreditWalletModel.findOne({ userId }).lean();
      expect(walletAfterAuth?.availableCredits).toBe(100);
      const activePlansAfterAuth = await UserPlanModel.find({ userId, status: "active" }).lean();
      expect(activePlansAfterAuth).toHaveLength(1);
      expect(activePlansAfterAuth[0]!.planSlug).toBe("free");

      const failedNotifsAfterAuth = await NotificationModel.find({
        userId,
        type: "payment_failed"
      }).lean();
      expect(failedNotifsAfterAuth).toHaveLength(0);
      const failedEmailsAfterAuth = capturedEmails.filter((e) =>
        (e.subject ?? "").toLowerCase().includes("failed")
      );
      expect(failedEmailsAfterAuth).toHaveLength(0);

      // 2) Subsequent payment.captured fulfills cleanly once and sends payment_success
      const capPayload = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_auth_notif_1",
              order_id: ord1,
              amount: proPlan!.priceInPaise,
              currency: proPlan!.currency,
              status: "captured",
              captured: true
            }
          }
        }
      });
      const capWhRes = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", signWebhook(capPayload))
        .set("x-razorpay-event-id", "evt_cap_after_auth_1")
        .send(capPayload);
      expect(capWhRes.status).toBe(200);

      const capturedPayment = await PaymentModel.findOne({ razorpayOrderId: ord1 }).lean();
      expect(capturedPayment?.status).toBe("CAPTURED");
      expect(capturedPayment?.fulfillmentStatus).toBe("FULFILLED");
      const walletAfterCap = await CreditWalletModel.findOne({ userId }).lean();
      expect(walletAfterCap?.availableCredits).toBe(100 + proPlan!.credits);
      const successNotifs = await NotificationModel.find({ userId, type: "payment_success" }).lean();
      expect(successNotifs).toHaveLength(1);
      expect(await NotificationModel.countDocuments({ userId, type: "payment_failed" })).toBe(0);

      // 3) Actual payment.failed still emits payment_failed notification and email
      const order2Res = await request(app)
        .post(API_ROUTES.payments.orders)
        .set("Origin", "http://localhost:5173")
        .set("Cookie", cookieHeader(cookies))
        .set("x-csrf-token", cookies.xzy_csrf!)
        .send({ planId: String(proPlan!._id) });
      const ord2 = order2Res.body.data.razorpayOrderId;
      const failPayload = JSON.stringify({
        event: "payment.failed",
        payload: {
          payment: {
            entity: {
              id: "pay_actual_fail_1",
              order_id: ord2,
              amount: proPlan!.priceInPaise,
              currency: proPlan!.currency,
              status: "failed",
              error_code: "CARD_DECLINED",
              error_description: "Insufficient funds"
            }
          }
        }
      });
      const failWhRes = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", signWebhook(failPayload))
        .set("x-razorpay-event-id", "evt_actual_fail_1")
        .send(failPayload);
      expect(failWhRes.status).toBe(200);

      const actualFailedNotifs = await NotificationModel.find({
        userId,
        type: "payment_failed"
      }).lean();
      expect(actualFailedNotifs).toHaveLength(1);
      const actualFailedEmails = capturedEmails.filter((e) =>
        (e.subject ?? "").toLowerCase().includes("failed")
      );
      expect(actualFailedEmails).toHaveLength(1);
    });

    it("CODE-02: retries transient FAILED webhooks safely with the same event ID without duplicating grants or plans", async () => {
      const { cookies, userId } = await registerAndLoginUser("wh.retry@example.com");
      const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();

      const orderRes = await request(app)
        .post(API_ROUTES.payments.orders)
        .set("Origin", "http://localhost:5173")
        .set("Cookie", cookieHeader(cookies))
        .set("x-csrf-token", cookies.xzy_csrf!)
        .send({ planId: String(proPlan!._id) });
      const { razorpayOrderId, payment } = orderRes.body.data;

      const payload = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_retry_transient_1",
              order_id: razorpayOrderId,
              amount: proPlan!.priceInPaise,
              currency: proPlan!.currency,
              status: "captured",
              captured: true
            }
          }
        }
      });
      const sig = signWebhook(payload);

      // 1) First delivery fails transiently inside the fulfillment transaction
      vi.spyOn(CreditLedgerModel, "create").mockRejectedValueOnce(
        new Error("Transient MongoDB write conflict")
      );
      const res1 = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", sig)
        .set("x-razorpay-event-id", "evt_retry_transient_1")
        .send(payload);
      expect(res1.status).toBe(500);

      const failedEvent = await WebhookEventModel.findOne({
        provider: "razorpay",
        razorpayEventId: "evt_retry_transient_1"
      }).lean();
      expect(failedEvent).toBeTruthy();
      expect(failedEvent?.processingStatus).toBe("FAILED");
      expect(failedEvent?.failureType).toBe("transient");
      expect(failedEvent?.attemptCount).toBe(1);
      expect(failedEvent?.failureReason).toContain("Transient MongoDB write conflict");
      expect((await PaymentModel.findById(payment.id).lean())?.status).toBe("PENDING");

      // 2) Razorpay retries using the exact same x-razorpay-event-id -> succeeds!
      const res2 = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", sig)
        .set("x-razorpay-event-id", "evt_retry_transient_1")
        .send(payload);
      expect(res2.status).toBe(200);
      expect(res2.body.data.status).toBe("PROCESSED");
      expect(res2.body.data.retried).toBe(true);
      expect(Boolean(res2.body.data.duplicate)).toBe(false);

      // Same single record preserved and updated cleanly
      const allEvents = await WebhookEventModel.find({
        provider: "razorpay",
        razorpayEventId: "evt_retry_transient_1"
      }).lean();
      expect(allEvents).toHaveLength(1);
      expect(allEvents[0]!.processingStatus).toBe("PROCESSED");
      expect(allEvents[0]!.attemptCount).toBe(2);
      expect(allEvents[0]!.failureType).toBeNull();
      expect(allEvents[0]!.failureReason).toBeNull();
      expect(allEvents[0]!.processedAt).toBeTruthy();

      // 3) Third duplicate delivery remains strictly idempotent
      const res3 = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", sig)
        .set("x-razorpay-event-id", "evt_retry_transient_1")
        .send(payload);
      expect(res3.status).toBe(200);
      expect(res3.body.data.duplicate).toBe(true);

      const finalEvent = await WebhookEventModel.findOne({
        provider: "razorpay",
        razorpayEventId: "evt_retry_transient_1"
      }).lean();
      expect(finalEvent?.attemptCount).toBe(2);

      // Verify exactly one paid plan activation, one paid grant, and exact wallet balance
      const wallet = await CreditWalletModel.findOne({ userId }).lean();
      expect(wallet?.availableCredits).toBe(100 + proPlan!.credits);
      const paidGrants = await CreditGrantModel.find({
        userId,
        idempotencyKey: `paid-plan-grant:${payment.id}`
      }).lean();
      expect(paidGrants).toHaveLength(1);
      const activePlans = await UserPlanModel.find({ userId, status: "active" }).lean();
      expect(activePlans).toHaveLength(1);
      expect(activePlans[0]!.planSlug).toBe("pro");
    });

    it("CODE-02: prevents concurrent duplicate webhook processing and recovers expired leases safely", async () => {
      const { cookies, userId } = await registerAndLoginUser("wh.concurrent@example.com");
      const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();

      const orderRes = await request(app)
        .post(API_ROUTES.payments.orders)
        .set("Origin", "http://localhost:5173")
        .set("Cookie", cookieHeader(cookies))
        .set("x-csrf-token", cookies.xzy_csrf!)
        .send({ planId: String(proPlan!._id) });
      const { razorpayOrderId, payment } = orderRes.body.data;

      const payload = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_concurrent_1",
              order_id: razorpayOrderId,
              amount: proPlan!.priceInPaise,
              currency: proPlan!.currency,
              status: "captured",
              captured: true
            }
          }
        }
      });
      const sig = signWebhook(payload);

      // Slow down ledger creation briefly so two concurrent deliveries overlap in-flight
      const originalCreate = CreditLedgerModel.create.bind(CreditLedgerModel);
      const createSpy = vi
        .spyOn(CreditLedgerModel, "create")
        .mockImplementation((async (...args: Parameters<typeof CreditLedgerModel.create>) => {
          await new Promise((resolve) => setTimeout(resolve, 120));
          return originalCreate(...args);
        }) as typeof CreditLedgerModel.create);

      const [r1, r2] = await Promise.all([
        request(app)
          .post(API_ROUTES.webhooks.razorpay)
          .set("Content-Type", "application/json")
          .set("x-razorpay-signature", sig)
          .set("x-razorpay-event-id", "evt_concurrent_1")
          .send(payload),
        request(app)
          .post(API_ROUTES.webhooks.razorpay)
          .set("Content-Type", "application/json")
          .set("x-razorpay-signature", sig)
          .set("x-razorpay-event-id", "evt_concurrent_1")
          .send(payload)
      ]);
      createSpy.mockRestore();

      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      const duplicates = [r1.body.data, r2.body.data].filter((d) => d.duplicate === true);
      const processed = [r1.body.data, r2.body.data].filter((d) => !d.duplicate && d.status === "PROCESSED");
      expect(processed).toHaveLength(1);
      expect(duplicates).toHaveLength(1);

      const eventDoc = await WebhookEventModel.findOne({
        provider: "razorpay",
        razorpayEventId: "evt_concurrent_1"
      }).lean();
      expect(eventDoc?.processingStatus).toBe("PROCESSED");
      expect(eventDoc?.attemptCount).toBe(1);

      const wallet = await CreditWalletModel.findOne({ userId }).lean();
      expect(wallet?.availableCredits).toBe(100 + proPlan!.credits);
      expect(
        await CreditGrantModel.countDocuments({
          userId,
          idempotencyKey: `paid-plan-grant:${payment.id}`
        })
      ).toBe(1);

      // Stale lease recovery: simulate crashed handler that left an expired RECEIVED lease
      const order2Res = await request(app)
        .post(API_ROUTES.payments.orders)
        .set("Origin", "http://localhost:5173")
        .set("Cookie", cookieHeader(cookies))
        .set("x-csrf-token", cookies.xzy_csrf!)
        .send({ planId: String(proPlan!._id) });
      const ord2 = order2Res.body.data.razorpayOrderId;
      await WebhookEventModel.create({
        provider: "razorpay",
        razorpayEventId: "evt_stale_lease_1",
        eventType: "payment.captured",
        relatedOrderId: ord2,
        relatedPaymentId: "pay_stale_lease_1",
        processingStatus: "RECEIVED",
        attemptCount: 1,
        processingOwner: "wh_crashed_owner",
        leaseExpiresAt: new Date(Date.now() - 5_000),
        lastAttemptAt: new Date(Date.now() - 65_000),
        receivedAt: new Date(Date.now() - 65_000)
      });

      const stalePayload = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_stale_lease_1",
              order_id: ord2,
              amount: proPlan!.priceInPaise,
              currency: proPlan!.currency,
              status: "captured",
              captured: true
            }
          }
        }
      });
      const staleRes = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", signWebhook(stalePayload))
        .set("x-razorpay-event-id", "evt_stale_lease_1")
        .send(stalePayload);
      expect(staleRes.status).toBe(200);
      expect(staleRes.body.data.status).toBe("PROCESSED");
      expect(staleRes.body.data.retried).toBe(true);

      const recoveredEvent = await WebhookEventModel.findOne({
        provider: "razorpay",
        razorpayEventId: "evt_stale_lease_1"
      }).lean();
      expect(recoveredEvent?.processingStatus).toBe("PROCESSED");
      expect(recoveredEvent?.attemptCount).toBe(2);
    });

    it("CODE-02: marks permanently invalid webhook failures non-retryable and returns 200 to stop infinite retries", async () => {
      const { cookies, userId } = await registerAndLoginUser("wh.permanent@example.com");
      const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();

      const orderRes = await request(app)
        .post(API_ROUTES.payments.orders)
        .set("Origin", "http://localhost:5173")
        .set("Cookie", cookieHeader(cookies))
        .set("x-csrf-token", cookies.xzy_csrf!)
        .send({ planId: String(proPlan!._id) });
      const { razorpayOrderId } = orderRes.body.data;

      // Permanent error: captured amount does not match order amount (409 PAYMENT_AMOUNT_MISMATCH)
      const mismatchPayload = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_perm_mismatch_1",
              order_id: razorpayOrderId,
              amount: 100,
              currency: proPlan!.currency,
              status: "captured",
              captured: true
            }
          }
        }
      });
      const sig = signWebhook(mismatchPayload);

      const res1 = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", sig)
        .set("x-razorpay-event-id", "evt_perm_mismatch_1")
        .send(mismatchPayload);
      expect(res1.status).toBe(200);
      expect(res1.body.data.status).toBe("FAILED");

      const permEvent = await WebhookEventModel.findOne({
        provider: "razorpay",
        razorpayEventId: "evt_perm_mismatch_1"
      }).lean();
      expect(permEvent?.processingStatus).toBe("FAILED");
      expect(permEvent?.failureType).toBe("permanent");
      expect(permEvent?.attemptCount).toBe(1);
      expect(permEvent?.failureReason).toContain("does not match");

      // Retrying the same permanently failed event must NOT reprocess or increment attemptCount
      const res2 = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", sig)
        .set("x-razorpay-event-id", "evt_perm_mismatch_1")
        .send(mismatchPayload);
      expect(res2.status).toBe(200);
      expect(res2.body.data.duplicate).toBe(true);
      expect(res2.body.data.status).toBe("FAILED");

      const permEventAfter = await WebhookEventModel.findOne({
        provider: "razorpay",
        razorpayEventId: "evt_perm_mismatch_1"
      }).lean();
      expect(permEventAfter?.attemptCount).toBe(1);
      expect((await CreditWalletModel.findOne({ userId }).lean())?.availableCredits).toBe(100);
    });

    it("CODE-02: safely retries a transiently failed refund webhook without duplicating refund IDs", async () => {
      const { cookies } = await registerAndLoginUser("wh.refund.retry@example.com");
      const proPlan = await PlanModel.findOne({ slug: "pro" }).lean();

      const orderRes = await request(app)
        .post(API_ROUTES.payments.orders)
        .set("Origin", "http://localhost:5173")
        .set("Cookie", cookieHeader(cookies))
        .set("x-csrf-token", cookies.xzy_csrf!)
        .send({ planId: String(proPlan!._id) });
      const { razorpayOrderId, payment } = orderRes.body.data;

      // Capture payment first
      const capPayload = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_rfnd_retry_1",
              order_id: razorpayOrderId,
              amount: proPlan!.priceInPaise,
              currency: proPlan!.currency,
              status: "captured",
              captured: true
            }
          }
        }
      });
      const capRes = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", signWebhook(capPayload))
        .set("x-razorpay-event-id", "evt_cap_for_rfnd_retry")
        .send(capPayload);
      expect(capRes.status).toBe(200);

      // Refund webhook fails transiently inside transaction on first delivery
      const partialRefund = Math.floor(proPlan!.priceInPaise / 2);
      const refundPayload = JSON.stringify({
        event: "refund.processed",
        payload: {
          payment: {
            entity: {
              id: "pay_rfnd_retry_1",
              order_id: razorpayOrderId,
              amount: proPlan!.priceInPaise,
              currency: proPlan!.currency,
              status: "captured",
              amount_refunded: partialRefund
            }
          },
          refund: {
            entity: {
              id: "rfnd_retry_1",
              payment_id: "pay_rfnd_retry_1",
              amount: partialRefund
            }
          }
        }
      });
      const refundSig = signWebhook(refundPayload);

      vi.spyOn(AuditLogModel, "create").mockRejectedValueOnce(
        new Error("Transient audit log write error")
      );
      const rfndRes1 = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", refundSig)
        .set("x-razorpay-event-id", "evt_rfnd_retry_1")
        .send(refundPayload);
      expect(rfndRes1.status).toBe(500);

      // Payment rolled back cleanly
      const paymentAfterFail = await PaymentModel.findById(payment.id).lean();
      expect(paymentAfterFail?.status).toBe("CAPTURED");
      expect(paymentAfterFail?.refundedAmountInPaise).toBe(0);

      // Retry succeeds with same event ID
      const rfndRes2 = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", refundSig)
        .set("x-razorpay-event-id", "evt_rfnd_retry_1")
        .send(refundPayload);
      expect(rfndRes2.status).toBe(200);
      expect(rfndRes2.body.data.status).toBe("PROCESSED");
      expect(rfndRes2.body.data.retried).toBe(true);

      // Duplicate delivery is ignored
      const rfndRes3 = await request(app)
        .post(API_ROUTES.webhooks.razorpay)
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", refundSig)
        .set("x-razorpay-event-id", "evt_rfnd_retry_1")
        .send(refundPayload);
      expect(rfndRes3.status).toBe(200);
      expect(rfndRes3.body.data.duplicate).toBe(true);

      const finalPayment = await PaymentModel.findById(payment.id).lean();
      expect(finalPayment?.status).toBe("PARTIALLY_REFUNDED");
      expect(finalPayment?.refundedAmountInPaise).toBe(partialRefund);
      expect(finalPayment?.refundIds).toEqual(["rfnd_retry_1"]);
      expect(
        await AuditLogModel.countDocuments({
          action: "payment.refunded",
          targetId: payment.id
        })
      ).toBe(1);
    });
  });
});
