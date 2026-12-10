import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuditLogModel,
  CreditLedgerModel,
  CreditWalletModel,
  CreditsService,
  PaymentModel,
  PlanModel,
  UserModel,
  UserPlanModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import type { RazorpayGateway, RazorpayPaymentResponse } from "@xzy/integrations";
import { reconcilePendingPayments } from "../processors/recovery.processor.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_phase5_worker_test?replicaSet=rs0";

describe("Worker Payment Reconciliation & Recovery (Real MongoDB rs0)", () => {
  let creditsService: CreditsService;
  let userId: string;
  let proPlanId: string;

  beforeAll(async () => {
    await connectDatabase(TEST_MONGO_URI);
  });

  afterAll(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      AuditLogModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await Promise.all([
      UserModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      AuditLogModel.deleteMany({})
    ]);

    creditsService = new CreditsService({ creditRolloverEnabled: false });
    const user = await UserModel.create({
      name: "Recovery User",
      email: "recovery@example.com",
      emailNormalized: "recovery@example.com",
      passwordHash: "hash",
      role: "user",
      status: "active",
      acceptedTermsAt: new Date()
    });
    userId = user._id.toString();

    const plan = await PlanModel.create({
      name: "Pro",
      slug: "pro",
      description: "Pro test plan",
      priceInPaise: 29900,
      currency: "INR",
      billingInterval: "one_time_30d",
      durationDays: 30,
      credits: 1000,
      wordLimit: 2500,
      isActive: true,
      isPublic: true,
      sortOrder: 1
    });
    proPlanId = plan._id.toString();
  });

  function makeMockRazorpay(
    fetchImpl: (paymentId: string) => Promise<RazorpayPaymentResponse>
  ): RazorpayGateway {
    return {
      isConfigured: () => true,
      isWebhookConfigured: () => true,
      getKeyId: () => "rzp_test_worker",
      createOrder: async () => {
        throw new Error("Not used in recovery");
      },
      fetchPayment: fetchImpl,
      verifyCheckoutSignature: () => false,
      verifyWebhookSignature: () => false
    };
  }

  it("recovers captured-but-unfulfilled payment, is idempotent on duplicate runs, and skips already fulfilled", async () => {
    const payment = await PaymentModel.create({
      userId,
      planId: proPlanId,
      internalOrderId: "ord_rec_1",
      razorpayOrderId: "order_rp_rec_1",
      razorpayPaymentId: "pay_rp_rec_1",
      amountInPaise: 29900,
      currency: "INR",
      status: "CAPTURED",
      fulfillmentStatus: "NOT_STARTED",
      idempotencyKey: "idem-rec-1",
      planSnapshot: {
        slug: "pro",
        name: "Pro",
        priceInPaise: 29900,
        currency: "INR",
        credits: 1000,
        durationDays: 30
      }
    });

    const fetchMock = vi.fn().mockResolvedValue({
      id: "pay_rp_rec_1",
      order_id: "order_rp_rec_1",
      amount: 29900,
      currency: "INR",
      status: "captured",
      captured: true,
      amount_refunded: 0
    } satisfies RazorpayPaymentResponse);

    const res1 = await reconcilePendingPayments({
      creditsService,
      razorpay: makeMockRazorpay(fetchMock)
    });
    expect(res1.fulfilled).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const updated = await PaymentModel.findById(payment._id).lean();
    expect(updated?.fulfillmentStatus).toBe("FULFILLED");

    const wallet = await CreditWalletModel.findOne({ userId }).lean();
    expect(wallet?.availableCredits).toBe(1000);

    const activePlans = await UserPlanModel.find({ userId, status: "active" }).lean();
    expect(activePlans).toHaveLength(1);

    const ledger = await CreditLedgerModel.find({ userId, type: "PLAN_GRANT" }).lean();
    expect(ledger).toHaveLength(1);

    // Duplicate & already-fulfilled run: fetchPayment is not even called again
    const res2 = await reconcilePendingPayments({
      creditsService,
      razorpay: makeMockRazorpay(fetchMock)
    });
    expect(res2.fulfilled).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await CreditWalletModel.findOne({ userId }).lean())?.availableCredits).toBe(1000);
  });

  it("recovers stale AUTHORIZED payment when captured, marks failed provider lookup FAILED, and expires unpaid stale orders", async () => {
    const oldTime = new Date(Date.now() - 120 * 60_000);

    await PaymentModel.create([
      {
        userId,
        planId: proPlanId,
        internalOrderId: "ord_stale_auth",
        razorpayOrderId: "order_stale_auth",
        razorpayPaymentId: "pay_stale_auth",
        amountInPaise: 29900,
        currency: "INR",
        status: "AUTHORIZED",
        fulfillmentStatus: "NOT_STARTED",
        idempotencyKey: "idem-stale-auth",
        planSnapshot: {
          slug: "pro",
          name: "Pro",
          priceInPaise: 29900,
          currency: "INR",
          credits: 1000,
          durationDays: 30
        },
        createdAt: oldTime,
        updatedAt: oldTime
      },
      {
        userId,
        planId: proPlanId,
        internalOrderId: "ord_stale_fail",
        razorpayOrderId: "order_stale_fail",
        razorpayPaymentId: "pay_stale_fail",
        amountInPaise: 29900,
        currency: "INR",
        status: "PENDING",
        fulfillmentStatus: "NOT_STARTED",
        idempotencyKey: "idem-stale-fail",
        planSnapshot: {
          slug: "pro",
          name: "Pro",
          priceInPaise: 29900,
          currency: "INR",
          credits: 1000,
          durationDays: 30
        },
        createdAt: oldTime,
        updatedAt: oldTime
      },
      {
        userId,
        planId: proPlanId,
        internalOrderId: "ord_stale_unpaid",
        razorpayOrderId: "order_stale_unpaid",
        razorpayPaymentId: null,
        amountInPaise: 29900,
        currency: "INR",
        status: "PENDING",
        fulfillmentStatus: "NOT_STARTED",
        idempotencyKey: "idem-stale-unpaid",
        planSnapshot: {
          slug: "pro",
          name: "Pro",
          priceInPaise: 29900,
          currency: "INR",
          credits: 1000,
          durationDays: 30
        },
        createdAt: oldTime,
        updatedAt: oldTime
      }
    ]);

    const gateway = makeMockRazorpay(async (pid) => {
      if (pid === "pay_stale_auth") {
        return {
          id: pid,
          order_id: "order_stale_auth",
          amount: 29900,
          currency: "INR",
          status: "captured",
          captured: true,
          amount_refunded: 0
        };
      }
      return {
        id: pid,
        order_id: "order_stale_fail",
        amount: 29900,
        currency: "INR",
        status: "failed",
        captured: false,
        amount_refunded: 0,
        error_code: "BAD_REQUEST_ERROR",
        error_description: "Declined"
      };
    });

    const result = await reconcilePendingPayments({ creditsService, razorpay: gateway });
    expect(result).toEqual({ fulfilled: 1, failed: 1, expired: 1 });

    expect((await PaymentModel.findOne({ internalOrderId: "ord_stale_fail" }).lean())?.status).toBe("FAILED");
    expect((await PaymentModel.findOne({ internalOrderId: "ord_stale_unpaid" }).lean())?.status).toBe("EXPIRED");
    expect((await CreditWalletModel.findOne({ userId }).lean())?.availableCredits).toBe(1000);
  });

  it("rolls back cleanly on MongoDB transaction failure and retries safely after transient provider error", async () => {
    const oldTime = new Date(Date.now() - 20 * 60_000);
    const payment = await PaymentModel.create({
      userId,
      planId: proPlanId,
      internalOrderId: "ord_tx_fail",
      razorpayOrderId: "order_tx_fail",
      razorpayPaymentId: "pay_tx_fail",
      amountInPaise: 29900,
      currency: "INR",
      status: "CAPTURED",
      fulfillmentStatus: "NOT_STARTED",
      idempotencyKey: "idem-tx-fail",
      planSnapshot: {
        slug: "pro",
        name: "Pro",
        priceInPaise: 29900,
        currency: "INR",
        credits: 1000,
        durationDays: 30
      },
      createdAt: oldTime,
      updatedAt: oldTime
    });

    // 1) Transient provider error leaves payment untouched for retry
    const transientGateway = makeMockRazorpay(async () => {
      throw new Error("Network timeout");
    });
    const resErr = await reconcilePendingPayments({ creditsService, razorpay: transientGateway });
    expect(resErr.fulfilled).toBe(0);
    expect((await PaymentModel.findById(payment._id).lean())?.fulfillmentStatus).toBe("NOT_STARTED");

    // 2) Transaction failure inside fulfillment rolls back completely
    const okGateway = makeMockRazorpay(async () => ({
      id: "pay_tx_fail",
      order_id: "order_tx_fail",
      amount: 29900,
      currency: "INR",
      status: "captured",
      captured: true,
      amount_refunded: 0
    }));
    vi.spyOn(CreditLedgerModel, "create").mockRejectedValueOnce(new Error("Simulated DB failure"));

    const resRollback = await reconcilePendingPayments({ creditsService, razorpay: okGateway });
    expect(resRollback.fulfilled).toBe(0);
    expect((await PaymentModel.findById(payment._id).lean())?.fulfillmentStatus).toBe("NOT_STARTED");
    expect(await UserPlanModel.countDocuments({ userId })).toBe(0);
    expect(await CreditWalletModel.countDocuments({ userId })).toBe(0);

    // 3) Next retry succeeds cleanly
    const resRetry = await reconcilePendingPayments({ creditsService, razorpay: okGateway });
    expect(resRetry.fulfilled).toBe(1);
    expect((await PaymentModel.findById(payment._id).lean())?.fulfillmentStatus).toBe("FULFILLED");
    expect((await CreditWalletModel.findOne({ userId }).lean())?.availableCredits).toBe(1000);
  });
});
