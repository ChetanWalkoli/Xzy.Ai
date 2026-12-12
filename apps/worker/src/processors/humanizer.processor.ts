import type { Job } from "bullmq";
import { AIProviderError, type AIProvider } from "@xzy/ai";
import {
  type CreditsService,
  HumanizationJobModel,
  HumanizationResultModel,
  withMongoTransaction
} from "@xzy/database";
import type { HumanizationJobPayload } from "@xzy/queues";
import { countWords } from "@xzy/validation";

export interface HumanizerProcessorDeps {
  aiProvider: AIProvider;
  creditsService: CreditsService;
  maxRetries: number;
  timeoutMs: number;
  onJobCompleted?: (ctx: { userId: string; jobId: string }) => Promise<void>;
  onJobFailed?: (ctx: { userId: string; jobId: string; errorCode: string }) => Promise<void>;
}

function logStructured(data: Record<string, unknown>): void {
  console.log(JSON.stringify({ service: "worker:humanizer", ...data }));
}

export function createHumanizerJobProcessor(deps: HumanizerProcessorDeps) {
  return async (job: Job<HumanizationJobPayload>): Promise<{ status: string }> => {
    const { jobId, userId } = job.data;

    const jobDoc = await HumanizationJobModel.findOne({ jobId, userId });
    if (!jobDoc) {
      logStructured({ event: "job_missing", jobId, userId });
      return { status: "MISSING" };
    }

    if (
      jobDoc.status === "COMPLETED" ||
      jobDoc.status === "FAILED" ||
      jobDoc.status === "CANCELLED"
    ) {
      logStructured({ event: "job_already_terminal", jobId, userId, status: jobDoc.status });
      return { status: jobDoc.status };
    }

    if (jobDoc.inputText === "[DELETED]") {
      logStructured({ event: "job_scrubbed_skip", jobId, userId, status: "CANCELLED" });
      return { status: "CANCELLED" };
    }

    if (jobDoc.cancelRequested) {
      await withMongoTransaction(async (session) => {
        const updated = await HumanizationJobModel.findOneAndUpdate(
          { _id: jobDoc._id, status: { $in: ["PENDING", "QUEUED"] } },
          { $set: { status: "CANCELLED", cancelledAt: new Date(), progress: 0 } },
          { new: true, session }
        );
        if (updated) {
          await deps.creditsService.refundReservation(
            updated.creditReservationId.toString(),
            "Job cancelled before processing",
            session
          );
        }
      });
      logStructured({ event: "job_cancelled_pre_run", jobId, userId, status: "CANCELLED" });
      return { status: "CANCELLED" };
    }

    // Recovery check: if a prior worker persisted the result but crashed before finalization
    const existingResult = await HumanizationResultModel.findOne({ jobId });
    if (existingResult) {
      await withMongoTransaction(async (session) => {
        await HumanizationJobModel.updateOne(
          { _id: jobDoc._id, status: { $in: ["PENDING", "QUEUED", "PROCESSING"] } },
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
        await deps.creditsService.finalizeReservation(
          jobDoc.creditReservationId.toString(),
          session
        );
      });
      logStructured({ event: "job_recovered_from_result", jobId, userId, status: "COMPLETED" });
      return { status: "COMPLETED" };
    }

    const activeJob = await HumanizationJobModel.findOneAndUpdate(
      { _id: jobDoc._id, status: { $in: ["PENDING", "QUEUED", "PROCESSING"] } },
      {
        $set: {
          status: "PROCESSING",
          startedAt: jobDoc.startedAt ?? new Date(),
          progress: 30,
          provider: deps.aiProvider.getProviderName(),
          model: deps.aiProvider.getModelName(),
          errorCode: null,
          errorMessage: null
        },
        $inc: { attemptCount: 1 }
      },
      { new: true }
    );

    if (!activeJob) {
      return { status: jobDoc.status };
    }

    logStructured({
      event: "ai_request_start",
      jobId,
      userId,
      provider: deps.aiProvider.getProviderName(),
      model: deps.aiProvider.getModelName(),
      attempt: activeJob.attemptCount
    });

    try {
      const aiResponse = await deps.aiProvider.humanize(activeJob.inputText, {
        settings: {
          tone: activeJob.settings.tone,
          style: activeJob.settings.style,
          strength: activeJob.settings.strength
        },
        timeoutMs: deps.timeoutMs,
        correlationId: jobId
      });

      // Check cooperative cancellation or account-deletion scrub before persisting any output
      const latestCheck = await HumanizationJobModel.findById(activeJob._id);
      if (
        !latestCheck ||
        latestCheck.cancelRequested ||
        latestCheck.status === "CANCELLED" ||
        latestCheck.inputText === "[DELETED]"
      ) {
        await withMongoTransaction(async (session) => {
          const cancelled = await HumanizationJobModel.findOneAndUpdate(
            { _id: activeJob._id, status: "PROCESSING" },
            { $set: { status: "CANCELLED", cancelledAt: new Date(), progress: 0 } },
            { new: true, session }
          );
          if (cancelled) {
            await deps.creditsService.refundReservation(
              cancelled.creditReservationId.toString(),
              "Job cancelled during processing",
              session
            );
          }
        });
        logStructured({ event: "job_cancelled_cooperative", jobId, userId, status: "CANCELLED" });
        return { status: "CANCELLED" };
      }

      const outputWordCount = Math.max(1, countWords(aiResponse.text));

      let committed = false;
      await withMongoTransaction(async (session) => {
        const finalizedJob = await HumanizationJobModel.findOneAndUpdate(
          {
            _id: activeJob._id,
            status: "PROCESSING",
            cancelRequested: false,
            inputText: { $ne: "[DELETED]" }
          },
          {
            $set: {
              status: "COMPLETED",
              progress: 100,
              completedAt: new Date(),
              provider: aiResponse.provider,
              model: aiResponse.model
            }
          },
          { new: true, session }
        );

        if (!finalizedJob) {
          return;
        }

        await HumanizationResultModel.updateOne(
          { jobId },
          {
            $setOnInsert: {
              jobId,
              humanizationJobId: activeJob._id,
              userId: activeJob.userId,
              humanizedText: aiResponse.text,
              outputWordCount,
              provider: aiResponse.provider,
              model: aiResponse.model,
              inputTokens: aiResponse.inputTokens,
              outputTokens: aiResponse.outputTokens,
              processingDurationMs: aiResponse.durationMs
            }
          },
          { upsert: true, session }
        );

        await deps.creditsService.finalizeReservation(
          activeJob.creditReservationId.toString(),
          session
        );
        committed = true;
      });

      if (!committed) {
        logStructured({ event: "job_aborted_during_commit", jobId, userId, status: "CANCELLED" });
        return { status: "CANCELLED" };
      }

      logStructured({
        event: "job_completed",
        jobId,
        userId,
        provider: aiResponse.provider,
        model: aiResponse.model,
        inputTokens: aiResponse.inputTokens,
        outputTokens: aiResponse.outputTokens,
        revisionAttempted: Boolean(aiResponse.revisionAttempted),
        durationMs: aiResponse.durationMs,
        status: "COMPLETED"
      });

      if (deps.onJobCompleted) {
        try {
          await deps.onJobCompleted({ userId, jobId });
        } catch (notifyErr) {
          logStructured({
            event: "notification_hook_error",
            jobId,
            userId,
            errorMessage: notifyErr instanceof Error ? notifyErr.message : String(notifyErr)
          });
        }
      }

      return { status: "COMPLETED" };
    } catch (err) {
      const normalized =
        err instanceof AIProviderError
          ? err
          : new AIProviderError("AI_UNAVAILABLE", "AI processing failed.", true);

      const hasMoreRetries = normalized.retryable && activeJob.attemptCount <= deps.maxRetries;

      if (hasMoreRetries) {
        await HumanizationJobModel.updateOne(
          { _id: activeJob._id },
          {
            $set: {
              errorCode: normalized.code,
              errorMessage: normalized.message
            }
          }
        );

        logStructured({
          event: "job_retry_scheduled",
          jobId,
          userId,
          provider: deps.aiProvider.getProviderName(),
          model: deps.aiProvider.getModelName(),
          attempt: activeJob.attemptCount,
          errorCode: normalized.code,
          httpStatus: normalized.httpStatus ?? null,
          providerErrorCode: normalized.providerErrorCode ?? null
        });

        throw normalized;
      }

      await withMongoTransaction(async (session) => {
        const failed = await HumanizationJobModel.findOneAndUpdate(
          { _id: activeJob._id, status: { $in: ["PENDING", "QUEUED", "PROCESSING"] } },
          {
            $set: {
              status: "FAILED",
              failedAt: new Date(),
              progress: 0,
              errorCode: normalized.code,
              errorMessage: normalized.message
            }
          },
          { new: true, session }
        );

        if (failed) {
          await deps.creditsService.refundReservation(
            failed.creditReservationId.toString(),
            `Refund for failed job (${normalized.code})`,
            session
          );
        }
      });

      logStructured({
        event: "job_failed_refunded",
        jobId,
        userId,
        provider: deps.aiProvider.getProviderName(),
        model: deps.aiProvider.getModelName(),
        status: "FAILED",
        errorCode: normalized.code,
        httpStatus: normalized.httpStatus ?? null,
        providerErrorCode: normalized.providerErrorCode ?? null
      });

      if (deps.onJobFailed) {
        try {
          await deps.onJobFailed({ userId, jobId, errorCode: normalized.code });
        } catch (notifyErr) {
          logStructured({
            event: "notification_hook_error",
            jobId,
            userId,
            errorMessage: notifyErr instanceof Error ? notifyErr.message : String(notifyErr)
          });
        }
      }

      return { status: "FAILED" };
    }
  };
}
