import {
  AuditLogModel,
  PaymentModel,
  toPaymentDto,
  withMongoTransaction
} from "@xzy/database";
import type { PaymentDto } from "@xzy/shared-types";
import { AppError } from "../../utils/errors.js";
import type { PlansService } from "../plans/plans.service.js";
import { canTransitionPaymentStatus, isCapturedOrRefundedStatus } from "./payment-state-machine.js";

export interface FulfillCapturedParams {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  amountInPaise: number;
  currency: string;
  checkoutSignatureVerified: boolean;
  source: "checkout_verify" | "webhook";
  ipAddress?: string | null;
}

export class PaymentFulfillmentService {
  constructor(private readonly plansService: PlansService) {}

  async fulfillCapturedPayment(
    params: FulfillCapturedParams
  ): Promise<{ payment: PaymentDto; fulfilled: boolean }> {
    return withMongoTransaction(async (session) => {
      const payment = await PaymentModel.findOne({
        razorpayOrderId: params.razorpayOrderId
      }).session(session);

      if (!payment) {
        throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment order not found.");
      }

      if (
        payment.fulfillmentStatus === "FULFILLED" ||
        isCapturedOrRefundedStatus(payment.status)
      ) {
        return { payment: toPaymentDto(payment), fulfilled: false };
      }

      if (!canTransitionPaymentStatus(payment.status, "CAPTURED")) {
        throw new AppError(
          409,
          "INVALID_PAYMENT_STATE",
          `Cannot fulfill payment in ${payment.status} state.`
        );
      }

      if (
        params.amountInPaise !== payment.amountInPaise ||
        params.currency.toUpperCase() !== payment.currency
      ) {
        throw new AppError(
          409,
          "PAYMENT_AMOUNT_MISMATCH",
          "Captured payment amount or currency does not match the order."
        );
      }

      const now = new Date();
      const updated = await PaymentModel.findOneAndUpdate(
        {
          _id: payment._id,
          fulfillmentStatus: { $ne: "FULFILLED" },
          status: { $in: ["CREATED", "ORDER_CREATED", "PENDING", "AUTHORIZED", "FAILED"] }
        },
        {
          $set: {
            status: "CAPTURED",
            fulfillmentStatus: "FULFILLED",
            razorpayPaymentId: params.razorpayPaymentId,
            paymentCapturedAt: now,
            planActivatedAt: now,
            failureCode: null,
            failureDescription: null,
            ...(params.checkoutSignatureVerified ? { checkoutSignatureVerified: true } : {})
          }
        },
        { new: true, session }
      );

      if (!updated) {
        const latest = await PaymentModel.findById(payment._id).session(session);
        return { payment: toPaymentDto(latest!), fulfilled: false };
      }

      await this.plansService.activatePaidPlanFromPayment(
        {
          userId: updated.userId,
          planId: updated.planId.toString(),
          paymentId: updated._id.toString()
        },
        session
      );

      await AuditLogModel.create(
        [
          {
            actorId: updated.userId,
            actorRole: "system",
            action: "payment.fulfilled",
            targetType: "payment",
            targetId: updated._id.toString(),
            reason: `Fulfilled via ${params.source}`,
            metadata: {
              source: params.source,
              razorpayOrderId: params.razorpayOrderId,
              razorpayPaymentId: params.razorpayPaymentId,
              amountInPaise: updated.amountInPaise,
              planSlug: updated.planSnapshot.slug
            },
            ipAddress: params.ipAddress ?? null
          }
        ],
        { session }
      );

      return { payment: toPaymentDto(updated), fulfilled: true };
    });
  }

  async recordAuthorizedPayment(params: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
  }): Promise<PaymentDto | null> {
    const updated = await PaymentModel.findOneAndUpdate(
      {
        razorpayOrderId: params.razorpayOrderId,
        status: { $in: ["CREATED", "ORDER_CREATED", "PENDING"] }
      },
      {
        $set: {
          status: "AUTHORIZED",
          razorpayPaymentId: params.razorpayPaymentId
        }
      },
      { new: true }
    );
    return updated ? toPaymentDto(updated) : null;
  }

  async recordFailedPayment(params: {
    razorpayOrderId: string;
    razorpayPaymentId?: string | null;
    failureCode?: string | null;
    failureDescription?: string | null;
  }): Promise<PaymentDto | null> {
    const updated = await PaymentModel.findOneAndUpdate(
      {
        razorpayOrderId: params.razorpayOrderId,
        status: { $in: ["CREATED", "ORDER_CREATED", "PENDING", "AUTHORIZED"] }
      },
      {
        $set: {
          status: "FAILED",
          ...(params.razorpayPaymentId ? { razorpayPaymentId: params.razorpayPaymentId } : {}),
          failureCode: params.failureCode ?? "PAYMENT_FAILED",
          failureDescription: params.failureDescription ?? "Payment failed"
        }
      },
      { new: true }
    );
    return updated ? toPaymentDto(updated) : null;
  }

  async recordRefundEvent(params: {
    razorpayPaymentId: string;
    refundId?: string | null;
    totalRefundedInPaise: number;
  }): Promise<PaymentDto | null> {
    return withMongoTransaction(async (session) => {
      const payment = await PaymentModel.findOne({
        razorpayPaymentId: params.razorpayPaymentId
      }).session(session);

      if (!payment) {
        return null;
      }

      if (
        payment.status !== "CAPTURED" &&
        payment.status !== "PARTIALLY_REFUNDED" &&
        payment.status !== "REFUNDED"
      ) {
        return toPaymentDto(payment);
      }

      const clampedRefund = Math.min(
        payment.amountInPaise,
        Math.max(payment.refundedAmountInPaise, params.totalRefundedInPaise)
      );
      const nextStatus =
        clampedRefund >= payment.amountInPaise ? "REFUNDED" : "PARTIALLY_REFUNDED";

      const updateOps: Record<string, unknown> = {
        $set: {
          status: nextStatus,
          refundedAmountInPaise: clampedRefund
        }
      };
      if (params.refundId) {
        updateOps.$addToSet = { refundIds: params.refundId };
      }

      const updated = await PaymentModel.findOneAndUpdate(
        { _id: payment._id },
        updateOps,
        { new: true, session }
      );

      await AuditLogModel.create(
        [
          {
            actorId: payment.userId,
            actorRole: "system",
            action: "payment.refunded",
            targetType: "payment",
            targetId: payment._id.toString(),
            reason: `Webhook refund recorded (${nextStatus})`,
            metadata: {
              razorpayPaymentId: params.razorpayPaymentId,
              refundId: params.refundId ?? null,
              refundedAmountInPaise: clampedRefund
            }
          }
        ],
        { session }
      );

      return updated ? toPaymentDto(updated) : null;
    });
  }
}
