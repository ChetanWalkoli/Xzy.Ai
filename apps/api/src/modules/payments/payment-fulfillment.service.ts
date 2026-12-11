import {
  AuditLogModel,
  PaymentModel,
  UserPlanModel,
  toPaymentDto,
  withMongoTransaction
} from "@xzy/database";
import type { PaymentDto } from "@xzy/shared-types";
import { AppError } from "../../utils/errors.js";
import type { NotificationsService } from "../notifications/notifications.service.js";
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
  constructor(
    private readonly plansService: PlansService,
    private readonly notificationsService?: NotificationsService
  ) {}

  async fulfillCapturedPayment(
    params: FulfillCapturedParams
  ): Promise<{ payment: PaymentDto; fulfilled: boolean }> {
    const result = await withMongoTransaction<{
      payment: PaymentDto;
      fulfilled: boolean;
      userId?: string;
    }>(async (session) => {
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

      return { payment: toPaymentDto(updated), fulfilled: true, userId: updated.userId.toString() };
    });

    if (result.fulfilled && result.userId && this.notificationsService) {
      try {
        await this.notificationsService.emitNotification({
          userId: result.userId,
          type: "payment_success",
          title: `Payment confirmed (${result.payment.planSnapshot.name})`,
          message: `Your ${result.payment.planSnapshot.name} pass is active with ${result.payment.planSnapshot.credits.toLocaleString()} credits.`,
          actionUrl: "/billing",
          dedupeKey: `pay-ok:${result.payment.id}`,
          emailSubject: `xzy.ai payment confirmed for ${result.payment.planSnapshot.name}`,
          emailSummary: `Your payment of ${result.payment.currency} ${(result.payment.amountInPaise / 100).toFixed(2)} for ${result.payment.planSnapshot.name} succeeded.`,
          preferenceCategory: "billing"
        });

        const activePlan = await UserPlanModel.findOne({
          userId: result.userId,
          status: "active"
        }).sort({ activatedAt: -1 });
        if (activePlan?.expiresAt) {
          await this.notificationsService.schedulePlanExpiryReminder({
            userId: result.userId,
            userPlanId: activePlan._id.toString(),
            expiresAt: activePlan.expiresAt
          });
        }
      } catch (err) {
        console.error("[payments] notification hook error:", err);
      }
    }

    return { payment: result.payment, fulfilled: result.fulfilled };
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
    if (updated && this.notificationsService) {
      try {
        await this.notificationsService.emitNotification({
          userId: updated.userId.toString(),
          type: "payment_failed",
          title: "Payment failed",
          message: `Your payment for ${updated.planSnapshot.name} failed (${updated.failureCode ?? "PAYMENT_FAILED"}).`,
          actionUrl: "/billing",
          dedupeKey: `pay-fail:${updated._id.toString()}`,
          emailSubject: "xzy.ai payment failed",
          emailSummary: `Your payment attempt for ${updated.planSnapshot.name} could not be completed.`,
          preferenceCategory: "billing"
        });
      } catch (err) {
        console.error("[payments] failed notification hook error:", err);
      }
    }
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
    if (updated && this.notificationsService) {
      try {
        await this.notificationsService.emitNotification({
          userId: updated.userId.toString(),
          type: "payment_failed",
          title: "Payment failed",
          message: `Your payment for ${updated.planSnapshot.name} failed (${updated.failureCode ?? "PAYMENT_FAILED"}).`,
          actionUrl: "/billing",
          dedupeKey: `pay-fail:${updated._id.toString()}`,
          emailSubject: "xzy.ai payment failed",
          emailSummary: `Your payment attempt for ${updated.planSnapshot.name} could not be completed.`,
          preferenceCategory: "billing"
        });
      } catch (err) {
        console.error("[payments] failed notification hook error:", err);
      }
    }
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
