import { randomBytes, randomUUID } from "node:crypto";
import type { Job } from "bullmq";
import {
  AuditLogModel,
  CreditReservationModel,
  type CreditsService,
  DeletionRequestModel,
  DocumentModel,
  HumanizationJobModel,
  HumanizationResultModel,
  NotificationDedupeModel,
  NotificationModel,
  SessionModel,
  SupportMessageModel,
  SupportTicketModel,
  Types,
  UserModel,
  withMongoTransaction
} from "@xzy/database";
import type { AccountDeletionJobPayload, EmailJobPayload } from "@xzy/queues";
import type { DeletionRequestSummaryDto } from "@xzy/shared-types";

export const DEFAULT_DELETION_LEASE_MS = 5 * 60 * 1000;

export interface DeletionProcessorDeps {
  creditsService: CreditsService;
  enqueueEmail: (payload: EmailJobPayload) => Promise<void>;
  leaseDurationMs?: number;
  workerId?: string;
  now?: () => Date;
}

export async function processAccountDeletionRequest(
  deps: DeletionProcessorDeps,
  payload: AccountDeletionJobPayload
): Promise<{ status: string; summary?: DeletionRequestSummaryDto | null }> {
  if (
    !Types.ObjectId.isValid(payload.deletionRequestId) ||
    !Types.ObjectId.isValid(payload.userId)
  ) {
    return { status: "invalid_id" };
  }

  const now = deps.now ? deps.now() : new Date();
  const leaseDurationMs = Math.max(1_000, deps.leaseDurationMs ?? DEFAULT_DELETION_LEASE_MS);
  const workerId = deps.workerId ?? `worker-${randomUUID()}`;
  const leaseExpiresAt = new Date(now.getTime() + leaseDurationMs);

  // Atomically claim either a due "requested" request or a stale "processing" request whose lease expired.
  const claimed = await DeletionRequestModel.findOneAndUpdate(
    {
      _id: payload.deletionRequestId,
      userId: payload.userId,
      $or: [
        { status: "requested" },
        {
          status: "processing",
          $or: [{ leaseExpiresAt: null }, { leaseExpiresAt: { $lte: now } }]
        }
      ]
    },
    {
      $set: {
        status: "processing",
        processingStartedAt: now,
        leaseExpiresAt,
        processingOwner: workerId,
        lastError: null
      },
      $inc: { attemptCount: 1 }
    },
    { new: true }
  );

  if (!claimed) {
    const existing = await DeletionRequestModel.findOne({
      _id: payload.deletionRequestId,
      userId: payload.userId
    });
    if (!existing) {
      return { status: "missing" };
    }
    if (existing.status === "completed") {
      return { status: "already_completed", summary: existing.summary };
    }
    if (existing.status === "cancelled") {
      return { status: "cancelled" };
    }
    return { status: "already_processing" };
  }

  const userBefore = await UserModel.findById(payload.userId).select("name email status");
  const originalEmail = userBefore?.email ?? null;
  const originalName = userBefore?.name ?? "User";

  const userObjectId = new Types.ObjectId(payload.userId);
  const completedAt = deps.now ? deps.now() : new Date();

  let summary: DeletionRequestSummaryDto;
  try {
    summary = await withMongoTransaction<DeletionRequestSummaryDto>(async (session) => {
      const activeReservations = await CreditReservationModel.find({
        userId: userObjectId,
        status: "RESERVED"
      }).session(session);

      let reservationsRefunded = 0;
      for (const reservation of activeReservations) {
        await deps.creditsService.refundReservation(
          reservation._id.toString(),
          "Automatic refund on account deletion",
          session
        );
        reservationsRefunded += 1;
      }

      // Cancel PENDING, QUEUED, and in-flight PROCESSING jobs so worker retries/completions cannot restore deleted text.
      await HumanizationJobModel.updateMany(
        { userId: userObjectId, status: { $in: ["PENDING", "QUEUED", "PROCESSING"] } },
        { $set: { status: "CANCELLED", cancelRequested: true, cancelledAt: completedAt, progress: 0 } }
      ).session(session);

      const sessionRes = await SessionModel.updateMany(
        { userId: userObjectId, revokedAt: null },
        { $set: { revokedAt: completedAt } }
      ).session(session);

      const docsRes = await DocumentModel.deleteMany({ userId: userObjectId }).session(session);
      const notifRes = await NotificationModel.deleteMany({ userId: userObjectId }).session(
        session
      );
      await NotificationDedupeModel.deleteMany({ userId: userObjectId }).session(session);
      const resultsRes = await HumanizationResultModel.deleteMany({
        userId: userObjectId
      }).session(session);

      const jobsRes = await HumanizationJobModel.updateMany(
        { userId: userObjectId, inputText: { $ne: "[DELETED]" } },
        { $set: { inputText: "[DELETED]", errorMessage: null } }
      ).session(session);

      const msgRes = await SupportMessageModel.updateMany(
        {
          senderId: userObjectId,
          senderRole: "user",
          body: { $ne: "[REDACTED_ON_ACCOUNT_DELETION]" }
        },
        { $set: { body: "[REDACTED_ON_ACCOUNT_DELETION]" } }
      ).session(session);

      await SupportTicketModel.updateMany(
        { userId: userObjectId },
        { $set: { subject: "[Redacted - Account Deleted]" } }
      ).session(session);

      await UserModel.updateOne(
        { _id: userObjectId },
        {
          $set: {
            name: "Deleted User",
            email: null,
            emailNormalized: null,
            passwordHash: `ANONYMIZED_${randomBytes(16).toString("hex")}`,
            status: "anonymized",
            emailVerifiedAt: null,
            emailVerificationTokenHash: null,
            emailVerificationExpiresAt: null,
            passwordResetTokenHash: null,
            passwordResetExpiresAt: null,
            mfa: {
              enabled: false,
              secretEncrypted: null,
              recoveryCodeHashes: [],
              enrolledAt: null
            }
          }
        }
      ).session(session);

      const computedSummary: DeletionRequestSummaryDto = {
        documentsDeleted: docsRes.deletedCount ?? 0,
        sessionsRevoked: sessionRes.modifiedCount ?? 0,
        jobsScrubbed: jobsRes.modifiedCount ?? 0,
        resultsDeleted: resultsRes.deletedCount ?? 0,
        notificationsDeleted: notifRes.deletedCount ?? 0,
        supportMessagesRedacted: msgRes.modifiedCount ?? 0,
        reservationsRefunded
      };

      const completionUpdate = await DeletionRequestModel.updateOne(
        { _id: claimed._id, status: "processing", processingOwner: workerId },
        {
          $set: {
            status: "completed",
            completedAt,
            leaseExpiresAt: null,
            processingOwner: null,
            lastError: null,
            summary: computedSummary
          }
        }
      ).session(session);

      if (completionUpdate.modifiedCount !== 1) {
        throw new Error("DELETION_LEASE_LOST");
      }

      await AuditLogModel.create(
        [
          {
            actorId: userObjectId,
            actorRole: "system",
            action: "privacy.deletion.completed",
            targetType: "DeletionRequest",
            targetId: claimed._id.toString(),
            reason: "Automated DPDP account deletion and PII anonymization completed",
            metadata: computedSummary as unknown as Record<string, unknown>,
            ipAddress: null
          }
        ],
        { session }
      );

      return computedSummary;
    });
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 300) : "Deletion processing failed";
    // Release lease immediately on caught transient error so BullMQ retry or sweeper can safely reclaim.
    await DeletionRequestModel.updateOne(
      { _id: claimed._id, status: "processing", processingOwner: workerId },
      {
        $set: {
          leaseExpiresAt: new Date(0),
          lastError: message
        }
      }
    ).catch(() => undefined);
    throw err;
  }

  if (originalEmail) {
    const emailClaim = await DeletionRequestModel.findOneAndUpdate(
      { _id: claimed._id, status: "completed", confirmationEmailEnqueuedAt: null },
      { $set: { confirmationEmailEnqueuedAt: deps.now ? deps.now() : new Date() } },
      { new: true }
    );
    if (emailClaim) {
      try {
        await deps.enqueueEmail({
          type: "deletion_update",
          to: originalEmail,
          recipientName: originalName,
          idempotencyKey: `del-done-${payload.deletionRequestId}`
        });
      } catch (err) {
        await DeletionRequestModel.updateOne(
          { _id: claimed._id, confirmationEmailEnqueuedAt: emailClaim.confirmationEmailEnqueuedAt },
          { $set: { confirmationEmailEnqueuedAt: null } }
        ).catch(() => undefined);
        console.error("[worker:deletion] confirmation email enqueue failed:", err);
      }
    }
  }

  return { status: "completed", summary };
}

export function createAccountDeletionProcessor(deps: DeletionProcessorDeps) {
  return async (
    job: Job<AccountDeletionJobPayload>
  ): Promise<{ status: string; summary?: DeletionRequestSummaryDto | null }> => {
    return processAccountDeletionRequest(deps, job.data);
  };
}

export async function recoverPendingDeletionRequests(deps: DeletionProcessorDeps): Promise<number> {
  const now = deps.now ? deps.now() : new Date();
  const due = await DeletionRequestModel.find({
    $or: [
      { status: "requested", scheduledFor: { $lte: now } },
      {
        status: "processing",
        $or: [{ leaseExpiresAt: null }, { leaseExpiresAt: { $lte: now } }]
      }
    ]
  })
    .sort({ scheduledFor: 1 })
    .limit(20);

  let processed = 0;
  for (const reqDoc of due) {
    const res = await processAccountDeletionRequest(deps, {
      deletionRequestId: reqDoc._id.toString(),
      userId: reqDoc.userId.toString()
    });
    if (res.status === "completed") {
      processed += 1;
    }
  }
  return processed;
}
