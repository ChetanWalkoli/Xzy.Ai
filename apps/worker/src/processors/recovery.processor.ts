import type { Queue } from "bullmq";
import {
  type CreditsService,
  HumanizationJobModel,
  HumanizationResultModel,
  OutboxEventModel,
  withMongoTransaction
} from "@xzy/database";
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
