import { randomUUID } from "node:crypto";
import type { Types } from "mongoose";
import {
  PaymentModel,
  PlanModel,
  WebhookEventModel,
  toPaymentDto,
  toWebhookEventDto,
  type UserDocument
} from "@xzy/database";
import { deriveWebhookDedupeId, type RazorpayGateway } from "@xzy/integrations";
import type {
  CreatePaymentOrderResult,
  PaymentDto,
  VerifyPaymentResult,
  WebhookEventDto
} from "@xzy/shared-types";
import type {
  AdminPaymentsQuery,
  CreatePaymentOrderInput,
  PaginationQuery,
  PaymentHistoryQuery,
  VerifyPaymentInput
} from "@xzy/validation";
import { AppError } from "../../utils/errors.js";
import type { PaymentFulfillmentService } from "./payment-fulfillment.service.js";

const WEBHOOK_PROCESSING_LEASE_MS = 60_000;

function isPermanentWebhookError(err: unknown): boolean {
  if (!(err instanceof AppError)) {
    return false;
  }
  return (
    err.statusCode >= 400 &&
    err.statusCode < 500 &&
    err.statusCode !== 408 &&
    err.statusCode !== 429
  );
}

interface RazorpayWebhookBody {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string | null;
        amount?: number;
        currency?: string;
        status?: string;
        amount_refunded?: number;
        error_code?: string | null;
        error_description?: string | null;
      };
    };
    refund?: {
      entity?: {
        id?: string;
        payment_id?: string;
        amount?: number;
      };
    };
  };
}

export class PaymentsService {
  constructor(
    private readonly razorpay: RazorpayGateway,
    private readonly fulfillment: PaymentFulfillmentService
  ) {}

  async createOrder(
    user: UserDocument,
    input: CreatePaymentOrderInput,
    headerIdempotencyKey?: string
  ): Promise<CreatePaymentOrderResult> {
    if (!this.razorpay.isConfigured()) {
      throw new AppError(
        503,
        "PAYMENTS_UNAVAILABLE",
        "Online payments are currently unavailable."
      );
    }

    if (!user.emailVerifiedAt) {
      throw new AppError(
        403,
        "EMAIL_NOT_VERIFIED",
        "Verify your email address before purchasing a plan."
      );
    }

    const plan = await PlanModel.findOne({
      _id: input.planId,
      isActive: true,
      isPublic: true
    });
    if (!plan) {
      throw new AppError(404, "PLAN_NOT_FOUND", "Requested plan was not found or is inactive.");
    }
    if (plan.priceInPaise <= 0) {
      throw new AppError(400, "INVALID_PAID_PLAN", "Selected plan does not require payment.");
    }

    const idempotencyKey = headerIdempotencyKey?.trim() || input.idempotencyKey || randomUUID();
    const existing = await PaymentModel.findOne({ userId: user._id, idempotencyKey });
    if (existing) {
      return {
        payment: toPaymentDto(existing),
        razorpayKeyId: this.razorpay.getKeyId(),
        razorpayOrderId: existing.razorpayOrderId,
        amountInPaise: existing.amountInPaise,
        currency: existing.currency
      };
    }

    const internalOrderId = `ord_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
    const rpOrder = await this.razorpay.createOrder({
      amountInPaise: plan.priceInPaise,
      currency: plan.currency,
      receipt: internalOrderId,
      notes: {
        userId: user._id.toString(),
        planSlug: plan.slug
      }
    });

    const payment = await PaymentModel.create({
      userId: user._id,
      planId: plan._id,
      internalOrderId,
      razorpayOrderId: rpOrder.id,
      amountInPaise: plan.priceInPaise,
      currency: plan.currency,
      status: "PENDING",
      planSnapshot: {
        slug: plan.slug,
        name: plan.name,
        priceInPaise: plan.priceInPaise,
        currency: plan.currency,
        credits: plan.credits,
        durationDays: plan.durationDays
      },
      idempotencyKey
    });

    return {
      payment: toPaymentDto(payment),
      razorpayKeyId: this.razorpay.getKeyId(),
      razorpayOrderId: payment.razorpayOrderId,
      amountInPaise: payment.amountInPaise,
      currency: payment.currency
    };
  }

  async verifyCheckout(
    userId: Types.ObjectId,
    input: VerifyPaymentInput,
    ipAddress?: string | null
  ): Promise<VerifyPaymentResult> {
    if (!this.razorpay.isConfigured()) {
      throw new AppError(503, "PAYMENTS_UNAVAILABLE", "Online payments are currently unavailable.");
    }

    const payment = await PaymentModel.findOne({
      razorpayOrderId: input.razorpay_order_id,
      userId
    });
    if (!payment) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment order not found.");
    }

    if (payment.status === "CAPTURED") {
      return { payment: toPaymentDto(payment), fulfilled: false };
    }

    const sigValid = this.razorpay.verifyCheckoutSignature({
      orderId: input.razorpay_order_id,
      paymentId: input.razorpay_payment_id,
      signature: input.razorpay_signature
    });
    if (!sigValid) {
      throw new AppError(400, "INVALID_PAYMENT_SIGNATURE", "Payment signature verification failed.");
    }

    // Independently verify payment status, amount, currency, and order association with Razorpay
    const rpPayment = await this.razorpay.fetchPayment(input.razorpay_payment_id);
    if (rpPayment.order_id !== payment.razorpayOrderId) {
      throw new AppError(400, "PAYMENT_ORDER_MISMATCH", "Payment does not belong to this order.");
    }
    if (
      rpPayment.amount !== payment.amountInPaise ||
      rpPayment.currency.toUpperCase() !== payment.currency
    ) {
      throw new AppError(
        409,
        "PAYMENT_AMOUNT_MISMATCH",
        "Payment amount or currency does not match order."
      );
    }

    if (rpPayment.status === "captured" || rpPayment.captured) {
      return this.fulfillment.fulfillCapturedPayment({
        razorpayOrderId: payment.razorpayOrderId,
        razorpayPaymentId: rpPayment.id,
        amountInPaise: rpPayment.amount,
        currency: rpPayment.currency,
        checkoutSignatureVerified: true,
        source: "checkout_verify",
        ipAddress
      });
    }

    if (rpPayment.status === "authorized") {
      await this.fulfillment.recordAuthorizedPayment({
        razorpayOrderId: payment.razorpayOrderId,
        razorpayPaymentId: rpPayment.id
      });
      throw new AppError(
        409,
        "PAYMENT_NOT_CAPTURED",
        "Payment is authorized and awaiting capture."
      );
    }

    if (rpPayment.status === "failed") {
      await this.fulfillment.recordFailedPayment({
        razorpayOrderId: payment.razorpayOrderId,
        razorpayPaymentId: rpPayment.id,
        failureCode: rpPayment.error_code,
        failureDescription: rpPayment.error_description
      });
      throw new AppError(402, "PAYMENT_FAILED", "Payment failed.");
    }

    throw new AppError(409, "PAYMENT_PENDING", "Payment has not been captured yet.");
  }

  async handleWebhook(
    rawBody: Buffer,
    signature: string | undefined,
    headerEventId: string | undefined
  ): Promise<{
    received: true;
    duplicate?: boolean;
    retried?: boolean;
    inProgress?: boolean;
    status: string;
  }> {
    if (!this.razorpay.isWebhookConfigured()) {
      throw new AppError(503, "WEBHOOK_NOT_CONFIGURED", "Webhook secret is not configured.");
    }

    if (!this.razorpay.verifyWebhookSignature(rawBody, signature ?? "")) {
      throw new AppError(400, "INVALID_WEBHOOK_SIGNATURE", "Invalid Razorpay webhook signature.");
    }

    let body: RazorpayWebhookBody;
    try {
      body = JSON.parse(rawBody.toString("utf8")) as RazorpayWebhookBody;
    } catch {
      throw new AppError(400, "INVALID_WEBHOOK_PAYLOAD", "Malformed webhook JSON payload.");
    }

    const eventType = body.event ?? "unknown";
    const payEntity = body.payload?.payment?.entity;
    const refundEntity = body.payload?.refund?.entity;
    const relatedOrderId = payEntity?.order_id ?? null;
    const relatedPaymentId = payEntity?.id ?? refundEntity?.payment_id ?? null;
    const razorpayEventId = deriveWebhookDedupeId(rawBody, headerEventId);

    const now = new Date();
    const ownerId = `wh_${randomUUID()}`;
    const leaseExpiresAt = new Date(now.getTime() + WEBHOOK_PROCESSING_LEASE_MS);
    let webhookDoc;
    let isRetry = false;

    try {
      webhookDoc = await WebhookEventModel.create({
        provider: "razorpay",
        razorpayEventId,
        eventType,
        relatedOrderId,
        relatedPaymentId,
        processingStatus: "RECEIVED",
        attemptCount: 1,
        processingOwner: ownerId,
        leaseExpiresAt,
        lastAttemptAt: now,
        failureType: null,
        receivedAt: now
      });
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) {
        throw err;
      }

      const reclaimed = await WebhookEventModel.findOneAndUpdate(
        {
          provider: "razorpay",
          razorpayEventId,
          $or: [
            { processingStatus: "FAILED", failureType: { $ne: "permanent" } },
            {
              processingStatus: "RECEIVED",
              $or: [{ leaseExpiresAt: null }, { leaseExpiresAt: { $lte: now } }]
            }
          ]
        },
        {
          $set: {
            processingStatus: "RECEIVED",
            processingOwner: ownerId,
            leaseExpiresAt,
            lastAttemptAt: now,
            failureReason: null,
            failureType: null
          },
          $inc: { attemptCount: 1 }
        },
        { new: true }
      );

      if (!reclaimed) {
        const existing = await WebhookEventModel.findOne({
          provider: "razorpay",
          razorpayEventId
        })
          .select("processingStatus failureType")
          .lean();

        if (!existing) {
          throw new AppError(
            503,
            "WEBHOOK_STATE_CONFLICT",
            "Webhook event state changed concurrently; please retry."
          );
        }

        if (existing.processingStatus === "RECEIVED") {
          return {
            received: true,
            duplicate: true,
            inProgress: true,
            status: "RECEIVED"
          };
        }

        if (existing.processingStatus === "FAILED" && existing.failureType === "permanent") {
          return {
            received: true,
            duplicate: true,
            status: "FAILED"
          };
        }

        return {
          received: true,
          duplicate: true,
          status: existing.processingStatus === "PROCESSED" ? "IGNORED" : existing.processingStatus
        };
      }

      webhookDoc = reclaimed;
      isRetry = true;
    }

    try {
      let finalStatus: "PROCESSED" | "IGNORED" = "PROCESSED";

      if ((eventType === "payment.captured" || eventType === "order.paid") && payEntity) {
        if (
          payEntity.order_id &&
          payEntity.id &&
          typeof payEntity.amount === "number" &&
          payEntity.currency
        ) {
          await this.fulfillment.fulfillCapturedPayment({
            razorpayOrderId: payEntity.order_id,
            razorpayPaymentId: payEntity.id,
            amountInPaise: payEntity.amount,
            currency: payEntity.currency,
            checkoutSignatureVerified: false,
            source: "webhook"
          });
        } else {
          finalStatus = "IGNORED";
        }
      } else if (eventType === "payment.authorized" && payEntity?.order_id && payEntity.id) {
        await this.fulfillment.recordAuthorizedPayment({
          razorpayOrderId: payEntity.order_id,
          razorpayPaymentId: payEntity.id
        });
      } else if (eventType === "payment.failed" && payEntity?.order_id) {
        await this.fulfillment.recordFailedPayment({
          razorpayOrderId: payEntity.order_id,
          razorpayPaymentId: payEntity.id ?? null,
          failureCode: payEntity.error_code ?? null,
          failureDescription: payEntity.error_description ?? null
        });
      } else if (
        (eventType === "refund.created" ||
          eventType === "refund.processed" ||
          eventType === "payment.refunded") &&
        relatedPaymentId
      ) {
        const totalRefunded =
          payEntity?.amount_refunded ?? refundEntity?.amount ?? 0;
        await this.fulfillment.recordRefundEvent({
          razorpayPaymentId: relatedPaymentId,
          refundId: refundEntity?.id ?? null,
          totalRefundedInPaise: totalRefunded
        });
      } else {
        finalStatus = "IGNORED";
      }

      await WebhookEventModel.updateOne(
        { _id: webhookDoc._id, processingOwner: ownerId },
        {
          $set: {
            processingStatus: finalStatus,
            failureType: null,
            failureReason: null,
            processingOwner: null,
            leaseExpiresAt: null,
            processedAt: new Date()
          }
        }
      );

      return {
        received: true,
        ...(isRetry ? { retried: true } : {}),
        status: finalStatus
      };
    } catch (err) {
      const permanent = isPermanentWebhookError(err);
      const failureReason =
        err instanceof Error ? err.message.slice(0, 500) : "Webhook processing error";

      await WebhookEventModel.updateOne(
        { _id: webhookDoc._id, processingOwner: ownerId },
        {
          $set: {
            processingStatus: "FAILED",
            failureType: permanent ? "permanent" : "transient",
            failureReason,
            processingOwner: null,
            leaseExpiresAt: null,
            ...(permanent ? { processedAt: new Date() } : {})
          }
        }
      );

      if (permanent) {
        return {
          received: true,
          status: "FAILED"
        };
      }

      throw err;
    }
  }

  async getPaymentById(userId: Types.ObjectId, paymentId: string): Promise<PaymentDto> {
    const payment = await PaymentModel.findOne({ _id: paymentId, userId });
    if (!payment) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found.");
    }
    return toPaymentDto(payment);
  }

  async listUserPayments(
    userId: Types.ObjectId,
    query: PaymentHistoryQuery
  ): Promise<{ payments: PaymentDto[]; total: number }> {
    const filter: Record<string, unknown> = { userId };
    if (query.status) {
      filter.status = query.status;
    }

    const skip = (query.page - 1) * query.limit;
    const sortDir = query.sortOrder === "asc" ? 1 : -1;

    const [docs, total] = await Promise.all([
      PaymentModel.find(filter)
        .sort({ createdAt: sortDir, _id: sortDir })
        .skip(skip)
        .limit(query.limit),
      PaymentModel.countDocuments(filter)
    ]);

    return { payments: docs.map(toPaymentDto), total };
  }

  async listPaymentsAdmin(
    query: AdminPaymentsQuery
  ): Promise<{ payments: PaymentDto[]; total: number }> {
    const filter: Record<string, unknown> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.search) {
      const escaped = query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");
      filter.$or = [
        { razorpayOrderId: regex },
        { razorpayPaymentId: regex },
        { internalOrderId: regex }
      ];
    }

    const skip = (query.page - 1) * query.limit;
    const sortDir = query.sortOrder === "asc" ? 1 : -1;

    const [docs, total] = await Promise.all([
      PaymentModel.find(filter)
        .sort({ createdAt: sortDir, _id: sortDir })
        .skip(skip)
        .limit(query.limit),
      PaymentModel.countDocuments(filter)
    ]);

    return { payments: docs.map(toPaymentDto), total };
  }

  async getPaymentAdmin(paymentId: string): Promise<PaymentDto> {
    const payment = await PaymentModel.findById(paymentId);
    if (!payment) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found.");
    }
    return toPaymentDto(payment);
  }

  async listWebhookEventsAdmin(
    query: PaginationQuery
  ): Promise<{ events: WebhookEventDto[]; total: number }> {
    const skip = (query.page - 1) * query.limit;
    const sortDir = query.sortOrder === "asc" ? 1 : -1;

    const [docs, total] = await Promise.all([
      WebhookEventModel.find({})
        .sort({ receivedAt: sortDir, _id: sortDir })
        .skip(skip)
        .limit(query.limit),
      WebhookEventModel.countDocuments({})
    ]);

    return { events: docs.map(toWebhookEventDto), total };
  }
}
