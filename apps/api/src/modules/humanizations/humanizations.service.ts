import { randomUUID } from "node:crypto";
import type { Types } from "mongoose";
import {
  type CreditsService,
  HumanizationJobModel,
  HumanizationResultModel,
  OutboxEventModel,
  toHumanizationJobDto,
  toHumanizationResultDto,
  withMongoTransaction,
  type UserDocument
} from "@xzy/database";
import type { HumanizationJobPayload } from "@xzy/queues";
import type {
  HumanizationHistoryItemDto,
  HumanizationJobDto,
  HumanizationResultDto
} from "@xzy/shared-types";
import {
  calculateCreditsFromWords,
  countWords,
  type HumanizationHistoryQuery,
  type SubmitHumanizationInput
} from "@xzy/validation";
import { AppError } from "../../utils/errors.js";
import type { PlansService } from "../plans/plans.service.js";

export interface HumanizationsServiceDeps {
  creditsService: CreditsService;
  plansService: PlansService;
  enqueueHumanization: (payload: HumanizationJobPayload) => Promise<void>;
}

function buildPreview(text: string, maxLen = 160): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, maxLen - 3)}...`;
}

export class HumanizationsService {
  constructor(private readonly deps: HumanizationsServiceDeps) {}

  async submit(
    user: UserDocument,
    input: SubmitHumanizationInput,
    headerIdempotencyKey?: string
  ): Promise<HumanizationJobDto> {
    if (!user.emailVerifiedAt) {
      throw new AppError(
        403,
        "EMAIL_NOT_VERIFIED",
        "Verify your email address before submitting humanization jobs."
      );
    }

    const inputWordCount = countWords(input.text);
    if (inputWordCount === 0) {
      throw new AppError(400, "INPUT_EMPTY", "Text to humanize cannot be empty.");
    }

    const { plan } = await this.deps.plansService.getCurrentUserPlan(user._id);
    const maxWords = plan?.wordLimit ?? 500;
    if (inputWordCount > maxWords) {
      throw new AppError(
        422,
        "PLAN_WORD_LIMIT_EXCEEDED",
        `Input exceeds your plan limit of ${maxWords} words (received ${inputWordCount} words).`
      );
    }

    const creditsRequired = calculateCreditsFromWords(inputWordCount);
    const idempotencyKey = headerIdempotencyKey?.trim() || input.idempotencyKey || randomUUID();

    const existing = await HumanizationJobModel.findOne({
      userId: user._id,
      idempotencyKey
    });
    if (existing) {
      return toHumanizationJobDto(existing);
    }

    const jobId = `hum_${randomUUID()}`;

    const createdJob = await withMongoTransaction(async (session) => {
      const { reservation } = await this.deps.creditsService.reserveCredits(
        user._id,
        creditsRequired,
        {
          referenceType: "humanization",
          referenceId: jobId
        },
        idempotencyKey,
        session
      );

      const [jobDoc] = await HumanizationJobModel.create(
        [
          {
            userId: user._id,
            jobId,
            idempotencyKey,
            status: "PENDING",
            inputText: input.text,
            inputWordCount,
            creditsRequired,
            creditReservationId: reservation.id,
            settings: input.settings,
            progress: 5
          }
        ],
        { session }
      );

      await OutboxEventModel.create(
        [
          {
            eventType: "humanization.queued",
            aggregateId: jobId,
            payload: {
              jobId,
              userId: user._id.toString()
            },
            status: "PENDING",
            nextAttemptAt: new Date()
          }
        ],
        { session }
      );

      return jobDoc!;
    });

    console.log(
      JSON.stringify({
        service: "api:humanizations",
        event: "job_created",
        jobId,
        userId: user._id.toString(),
        inputWordCount,
        creditsRequired
      })
    );

    // Best-effort immediate publish; outbox relay recovers if Redis is transiently down.
    try {
      await this.deps.enqueueHumanization({
        jobId,
        userId: user._id.toString()
      });

      await OutboxEventModel.updateOne(
        { eventType: "humanization.queued", aggregateId: jobId, status: "PENDING" },
        { $set: { status: "PUBLISHED", publishedAt: new Date() } }
      );

      const queued = await HumanizationJobModel.findOneAndUpdate(
        { _id: createdJob._id, status: "PENDING" },
        { $set: { status: "QUEUED", progress: 10 } },
        { new: true }
      );

      console.log(
        JSON.stringify({
          service: "api:humanizations",
          event: "queue_published",
          jobId,
          status: queued?.status ?? "QUEUED"
        })
      );

      return toHumanizationJobDto(queued ?? createdJob);
    } catch (err) {
      console.error(
        JSON.stringify({
          service: "api:humanizations",
          event: "queue_publish_deferred_to_outbox",
          jobId,
          errorMessage: err instanceof Error ? err.message : "Queue publish failed"
        })
      );
      return toHumanizationJobDto(createdJob);
    }
  }

  async getJobStatus(userId: Types.ObjectId, jobId: string): Promise<HumanizationJobDto> {
    const job = await HumanizationJobModel.findOne({ jobId, userId }).select("-inputText");
    if (!job) {
      throw new AppError(404, "JOB_NOT_FOUND", "Humanization job not found.");
    }
    return toHumanizationJobDto(job);
  }

  async getJobResult(userId: Types.ObjectId, jobId: string): Promise<HumanizationResultDto> {
    const job = await HumanizationJobModel.findOne({ jobId, userId });
    if (!job) {
      throw new AppError(404, "JOB_NOT_FOUND", "Humanization job not found.");
    }

    if (job.status !== "COMPLETED") {
      throw new AppError(
        409,
        "JOB_NOT_COMPLETED",
        `Result is unavailable while job status is ${job.status}.`
      );
    }

    const result = await HumanizationResultModel.findOne({ jobId, userId });
    if (!result) {
      throw new AppError(404, "RESULT_NOT_FOUND", "Humanization result not found.");
    }

    return toHumanizationResultDto(result, job.inputText, job.inputWordCount);
  }

  async cancelJob(userId: Types.ObjectId, jobId: string): Promise<HumanizationJobDto> {
    const job = await HumanizationJobModel.findOne({ jobId, userId });
    if (!job) {
      throw new AppError(404, "JOB_NOT_FOUND", "Humanization job not found.");
    }

    if (job.status === "COMPLETED") {
      throw new AppError(409, "JOB_ALREADY_COMPLETED", "Completed jobs cannot be cancelled.");
    }

    if (job.status === "FAILED") {
      throw new AppError(409, "JOB_CANNOT_BE_CANCELLED", "Failed jobs cannot be cancelled.");
    }

    if (job.status === "CANCELLED") {
      return toHumanizationJobDto(job);
    }

    if (job.status === "PENDING" || job.status === "QUEUED") {
      const updated = await withMongoTransaction(async (session) => {
        const cancelled = await HumanizationJobModel.findOneAndUpdate(
          { _id: job._id, status: { $in: ["PENDING", "QUEUED"] } },
          {
            $set: {
              status: "CANCELLED",
              cancelRequested: true,
              cancelledAt: new Date(),
              progress: 0
            }
          },
          { new: true, session }
        );

        if (cancelled) {
          await this.deps.creditsService.refundReservation(
            cancelled.creditReservationId.toString(),
            "Job cancelled by user",
            session
          );
          return cancelled;
        }
        return null;
      });

      if (updated) {
        return toHumanizationJobDto(updated);
      }
    }

    // Cooperative cancellation if job transitioned to PROCESSING
    const marked = await HumanizationJobModel.findOneAndUpdate(
      { _id: job._id, status: "PROCESSING" },
      { $set: { cancelRequested: true } },
      { new: true }
    );

    return toHumanizationJobDto(marked ?? job);
  }

  async listHistory(
    userId: Types.ObjectId,
    query: HumanizationHistoryQuery
  ): Promise<{ items: HumanizationHistoryItemDto[]; total: number }> {
    const filter: Record<string, unknown> = { userId };
    if (query.status) {
      filter.status = query.status;
    }
    if (query.from || query.to) {
      const dateRange: Record<string, Date> = {};
      if (query.from) dateRange.$gte = new Date(query.from);
      if (query.to) dateRange.$lte = new Date(query.to);
      filter.createdAt = dateRange;
    }

    const skip = (query.page - 1) * query.limit;
    const sortDir = query.sortOrder === "asc" ? 1 : -1;

    const [jobs, total] = await Promise.all([
      HumanizationJobModel.find(filter)
        .sort({ createdAt: sortDir, _id: sortDir })
        .skip(skip)
        .limit(query.limit),
      HumanizationJobModel.countDocuments(filter)
    ]);

    const completedIds = jobs.filter((j) => j.status === "COMPLETED").map((j) => j.jobId);
    const results =
      completedIds.length > 0
        ? await HumanizationResultModel.find({ userId, jobId: { $in: completedIds } })
        : [];
    const resultMap = new Map(results.map((r) => [r.jobId, r]));

    const items: HumanizationHistoryItemDto[] = jobs.map((job) => {
      const res = resultMap.get(job.jobId);
      return {
        jobId: job.jobId,
        status: job.status,
        inputWordCount: job.inputWordCount,
        creditsRequired: job.creditsRequired,
        settings: {
          tone: job.settings.tone,
          style: job.settings.style,
          strength: job.settings.strength
        },
        originalPreview: buildPreview(job.inputText),
        outputPreview: res ? buildPreview(res.humanizedText) : null,
        processingDurationMs: res ? res.processingDurationMs : null,
        createdAt: job.createdAt.toISOString(),
        completedAt: job.completedAt ? job.completedAt.toISOString() : null
      };
    });

    return { items, total };
  }
}
