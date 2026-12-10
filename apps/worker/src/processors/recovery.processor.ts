import type { Queue } from "bullmq";
import {
  AuditLogModel,
  type CreditsService,
  HumanizationJobModel,
  HumanizationResultModel,
  OutboxEventModel,
  PaymentModel,
  PlanModel,
  UserPlanModel,
  withMongoTransaction
} from "@xzy/database";
import type { RazorpayGateway } from "@xzy/integrations";
import { enqueueHumanizationJob, type HumanizationJobPayload } from "@xzy/queues";

export async function relayPendingOutboxEvents(
  queue: Queue<HumanizationJobPayload>,
  limit = 50
): Promise<number> {
  const now = new Date();
  const events = await OutboxEventModel.find({
    status: "PENDING",
    nextAttemptAt: { $lte: now }
  })
    .sort({ createdAt: 1 })
    .limit(limit);

  let publishedCount = 0;

  for (const evt of events) {
    try {
      await enqueueHumanizationJob(queue, {
        jobId: evt.payload.jobId,
        userId: evt.payload.userId
      });

      await OutboxEventModel.updateOne(
        { _id: evt._id, status: "PENDING" },
        { $set: { status: "PUBLISHED", publishedAt: new Date(), lastError: null } }
      );

      await HumanizationJobModel.updateOne(
        { jobId: evt.payload.jobId, status: "PENDING" },
        { $set: { status: "QUEUED", progress: 10 } }
      );

      publishedCount += 1;
    } catch (err) {
      const attempts = evt.attempts + 1;
      const delayMs = Math.min(60_000, attempts * 5_000);
      await OutboxEventModel.updateOne(
        { _id: evt._id },
        {
          $set: {
            attempts,
            lastError: err instanceof Error ? err.message.slice(0, 500) : "Queue publish failed",
            nextAttemptAt: new Date(Date.now() + delayMs),
            status: attempts >= 10 ? "FAILED" : "PENDING"
          }
        }
      );
    }
  }

  return publishedCount;
}

export async function recoverStaleHumanizationJobs(
  creditsService: CreditsService,
  staleThresholdMs: number,
  limit = 50
): Promise<number> {
  const cutoff = new Date(Date.now() - staleThresholdMs);
  const staleJobs = await HumanizationJobModel.find({
    status: { $in: ["PENDING", "QUEUED", "PROCESSING"] },
    updatedAt: { $lte: cutoff }
  }).limit(limit);

  let recoveredCount = 0;

  for (const job of staleJobs) {
    const existingResult = await HumanizationResultModel.findOne({ jobId: job.jobId });

    await withMongoTransaction(async (session) => {
      if (existingResult) {
        await HumanizationJobModel.updateOne(
          { _id: job._id, status: { $in: ["PENDING", "QUEUED", "PROCESSING"] } },
          {
            $set: {
              status: "COMPLETED",
              progress: 100,
              completedAt: new Date(),
              provider: existingResult.provider,
              model: existingResult.model
            }
          },
          { session }
        );
        await creditsService.finalizeReservation(job.creditReservationId.toString(), session);
      } else {
        const updated = await HumanizationJobModel.findOneAndUpdate(
          { _id: job._id, status: { $in: ["PENDING", "QUEUED", "PROCESSING"] } },
          {
            $set: {
              status: "FAILED",
              failedAt: new Date(),
              progress: 0,
              errorCode: "JOB_EXPIRED",
              errorMessage: "Job exceeded processing window and credits were refunded."
            }
          },
          { new: true, session }
        );
        if (updated) {
          await creditsService.refundReservation(
            updated.creditReservationId.toString(),
            "Recovered stale humanization job",
            session
          );
        }
      }
    });

    recoveredCount += 1;
  }

  return recoveredCount;
}

export interface ReconcilePaymentsOptions {
  creditsService: CreditsService;
  razorpay?: RazorpayGateway | null;
  stalePendingMs?: number;
  expirePendingMs?: number;
  limit?: number;
}

export async function reconcilePendingPayments(
  options: ReconcilePaymentsOptions
): Promise<{ fulfilled: number; failed: number; expired: number }> {
  const stalePendingMs = options.stalePendingMs ?? 5 * 60_000;
  const expirePendingMs = options.expirePendingMs ?? 60 * 60_000;
  const limit = options.limit ?? 20;
  const now = Date.now();

  let fulfilled = 0;
  let failed = 0;
  let expired = 0;

  // 1) Reconcile captured-but-unfulfilled or stale pending/authorized payments with Razorpay
  if (options.razorpay?.isConfigured()) {
    const staleCutoff = new Date(now - stalePendingMs);
    const candidates = await PaymentModel.find({
      $or: [
        { status: "CAPTURED", fulfillmentStatus: { $ne: "FULFILLED" } },
        {
          status: { $in: ["PENDING", "AUTHORIZED"] },
          razorpayPaymentId: { $type: "string" },
          updatedAt: { $lte: staleCutoff }
        }
      ]
    })
      .sort({ updatedAt: 1 })
      .limit(limit);

    for (const payment of candidates) {
      if (!payment.razorpayPaymentId) continue;
      try {
        const rp = await options.razorpay.fetchPayment(payment.razorpayPaymentId);
        if (
          rp.order_id !== payment.razorpayOrderId ||
          rp.amount !== payment.amountInPaise ||
          rp.currency.toUpperCase() !== payment.currency
        ) {
          continue;
        }

        if (rp.status === "captured" || rp.captured) {
          const didFulfill = await withMongoTransaction(async (session) => {
            const updated = await PaymentModel.findOneAndUpdate(
              { _id: payment._id, fulfillmentStatus: { $ne: "FULFILLED" } },
              {
                $set: {
                  status: "CAPTURED",
                  fulfillmentStatus: "FULFILLED",
                  paymentCapturedAt: payment.paymentCapturedAt ?? new Date(),
                  planActivatedAt: new Date(),
                  failureCode: null,
                  failureDescription: null
                }
              },
              { new: true, session }
            );
            if (!updated) return false;

            const plan = await PlanModel.findById(updated.planId).session(session);
            const durationDays =
              updated.planSnapshot.durationDays > 0 ? updated.planSnapshot.durationDays : 30;
            const activatedAt = new Date();
            const expiresAt = new Date(activatedAt.getTime() + durationDays * 24 * 60 * 60 * 1000);

            await UserPlanModel.updateMany(
              { userId: updated.userId, status: "active" },
              { $set: { status: "superseded" } },
              { session }
            );
            await UserPlanModel.create(
              [
                {
                  userId: updated.userId,
                  planId: plan?._id ?? updated.planId,
                  planSlug: updated.planSnapshot.slug,
                  planName: updated.planSnapshot.name,
                  status: "active",
                  startsAt: activatedAt,
                  expiresAt,
                  activatedAt,
                  source: "payment",
                  metadata: { paymentId: updated._id.toString(), reconciled: true }
                }
              ],
              { session }
            );

            if (updated.planSnapshot.credits > 0) {
              await options.creditsService.grantCredits(
                updated.userId,
                updated.planSnapshot.credits,
                {
                  bucket: "plan",
                  type: "PLAN_GRANT",
                  referenceType: "payment",
                  referenceId: updated._id.toString(),
                  description: `${updated.planSnapshot.name} plan credit allocation`,
                  expiresAt
                },
                `paid-plan-grant:${updated._id.toString()}`,
                session
              );
            }

            await AuditLogModel.create(
              [
                {
                  actorId: updated.userId,
                  actorRole: "system",
                  action: "payment.reconciled_fulfilled",
                  targetType: "payment",
                  targetId: updated._id.toString(),
                  reason: "Worker reconciliation fulfilled verified captured payment",
                  metadata: {
                    razorpayOrderId: updated.razorpayOrderId,
                    razorpayPaymentId: updated.razorpayPaymentId
                  }
                }
              ],
              { session }
            );
            return true;
          });
          if (didFulfill) fulfilled += 1;
        } else if (rp.status === "failed") {
          const res = await PaymentModel.updateOne(
            { _id: payment._id, status: { $in: ["CREATED", "ORDER_CREATED", "PENDING", "AUTHORIZED"] } },
            {
              $set: {
                status: "FAILED",
                failureCode: rp.error_code ?? "PAYMENT_FAILED",
                failureDescription: rp.error_description ?? "Payment failed at provider"
              }
            }
          );
          if (res.modifiedCount > 0) failed += 1;
        }
      } catch {
        // Leave for next reconciliation cycle on transient provider error
      }
    }
  }

  // 2) Expire stale unpaid orders that have no payment ID after expirePendingMs
  const expireCutoff = new Date(now - expirePendingMs);
  const expireResult = await PaymentModel.updateMany(
    {
      status: { $in: ["CREATED", "ORDER_CREATED", "PENDING"] },
      razorpayPaymentId: null,
      createdAt: { $lte: expireCutoff }
    },
    { $set: { status: "EXPIRED" } }
  );
  expired += expireResult.modifiedCount;

  return { fulfilled, failed, expired };
}
