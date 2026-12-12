import {
  AuditLogModel,
  CreditGrantModel,
  CreditLedgerModel,
  CreditWalletModel,
  DeletionRequestModel,
  DocumentModel,
  HumanizationJobModel,
  HumanizationResultModel,
  NotificationModel,
  PaymentModel,
  SessionModel,
  SupportMessageModel,
  SupportTicketModel,
  type Types,
  UserModel,
  UserPlanModel,
  toAuthUserDto,
  toCreditGrantExportDto,
  toCreditLedgerEntryDto,
  toCreditWalletDto,
  toDeletionRequestDto,
  toSavedDocumentDto,
  toHumanizationJobDto,
  toNotificationDto,
  toPaymentDto,
  toSessionDto,
  toSupportMessageDto,
  toSupportTicketDto,
  toUserPlanDto,
  withMongoTransaction
} from "@xzy/database";
import type { AccountDeletionJobPayload } from "@xzy/queues";
import type { DeletionRequestDto, PrivacyExportDto } from "@xzy/shared-types";
import type { CreateDeletionRequestInput } from "@xzy/validation";
import { verifyPassword } from "../../utils/crypto.js";
import { AppError } from "../../utils/errors.js";

const RETENTION_NOTICE =
  "Personal content (documents, notifications, and humanization text) is deleted or scrubbed on account deletion. Active-account humanization text retention duration remains pending stakeholder approval (UNRES-005); scrubbed or deleted text is exported as null. Anonymized financial, credit-ledger, and audit records are retained per applicable tax and accounting obligations.";

const DEFAULT_EXPORT_BATCH_SIZE = 200;

async function fetchAllCursorBatched<T extends { _id: Types.ObjectId }>(
  fetchBatch: (afterId: Types.ObjectId | null, limit: number) => Promise<T[]>,
  batchSize: number
): Promise<T[]> {
  const results: T[] = [];
  let lastId: Types.ObjectId | null = null;
  for (;;) {
    const batch = await fetchBatch(lastId, batchSize);
    if (batch.length === 0) break;
    results.push(...batch);
    if (batch.length < batchSize) break;
    lastId = batch[batch.length - 1]!._id;
  }
  return results;
}

export class PrivacyService {
  private readonly exportBatchSize: number;

  constructor(
    private readonly enqueueAccountDeletion?: (payload: AccountDeletionJobPayload) => Promise<void>,
    options?: { exportBatchSize?: number }
  ) {
    this.exportBatchSize = Math.max(1, options?.exportBatchSize ?? DEFAULT_EXPORT_BATCH_SIZE);
  }

  async exportUserData(
    userId: Types.ObjectId,
    currentSessionId: Types.ObjectId,
    ipAddress: string | null
  ): Promise<PrivacyExportDto> {
    const user = await UserModel.findById(userId).select(
      "-passwordHash -mfa.secretEncrypted -mfa.recoveryCodeHashes -emailVerificationTokenHash -passwordResetTokenHash"
    );
    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    }

    const batchSize = this.exportBatchSize;

    const [
      sessions,
      plans,
      wallet,
      creditGrants,
      ledgerEntries,
      payments,
      documents,
      jobs,
      results,
      notifications,
      tickets,
      latestDeletion
    ] = await Promise.all([
      fetchAllCursorBatched(
        (afterId, limit) =>
          SessionModel.find({ userId, ...(afterId ? { _id: { $gt: afterId } } : {}) })
            .select("-tokenHash")
            .sort({ _id: 1 })
            .limit(limit),
        batchSize
      ),
      fetchAllCursorBatched(
        (afterId, limit) =>
          UserPlanModel.find({ userId, ...(afterId ? { _id: { $gt: afterId } } : {}) })
            .sort({ _id: 1 })
            .limit(limit),
        batchSize
      ),
      CreditWalletModel.findOne({ userId }),
      fetchAllCursorBatched(
        (afterId, limit) =>
          CreditGrantModel.find({ userId, ...(afterId ? { _id: { $gt: afterId } } : {}) })
            .sort({ _id: 1 })
            .limit(limit),
        batchSize
      ),
      fetchAllCursorBatched(
        (afterId, limit) =>
          CreditLedgerModel.find({ userId, ...(afterId ? { _id: { $gt: afterId } } : {}) })
            .sort({ _id: 1 })
            .limit(limit),
        batchSize
      ),
      fetchAllCursorBatched(
        (afterId, limit) =>
          PaymentModel.find({ userId, ...(afterId ? { _id: { $gt: afterId } } : {}) })
            .sort({ _id: 1 })
            .limit(limit),
        batchSize
      ),
      fetchAllCursorBatched(
        (afterId, limit) =>
          DocumentModel.find({ userId, ...(afterId ? { _id: { $gt: afterId } } : {}) })
            .sort({ _id: 1 })
            .limit(limit),
        batchSize
      ),
      fetchAllCursorBatched(
        (afterId, limit) =>
          HumanizationJobModel.find({ userId, ...(afterId ? { _id: { $gt: afterId } } : {}) })
            .sort({ _id: 1 })
            .limit(limit),
        batchSize
      ),
      fetchAllCursorBatched(
        (afterId, limit) =>
          HumanizationResultModel.find({ userId, ...(afterId ? { _id: { $gt: afterId } } : {}) })
            .select("_id jobId humanizedText")
            .sort({ _id: 1 })
            .limit(limit),
        batchSize
      ),
      fetchAllCursorBatched(
        (afterId, limit) =>
          NotificationModel.find({ userId, ...(afterId ? { _id: { $gt: afterId } } : {}) })
            .sort({ _id: 1 })
            .limit(limit),
        batchSize
      ),
      fetchAllCursorBatched(
        (afterId, limit) =>
          SupportTicketModel.find({ userId, ...(afterId ? { _id: { $gt: afterId } } : {}) })
            .sort({ _id: 1 })
            .limit(limit),
        batchSize
      ),
      DeletionRequestModel.findOne({ userId }).sort({ createdAt: -1 })
    ]);

    sessions.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    plans.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    creditGrants.sort((a, b) => {
      const aExp = a.expiresAt ? a.expiresAt.getTime() : Number.MAX_SAFE_INTEGER;
      const bExp = b.expiresAt ? b.expiresAt.getTime() : Number.MAX_SAFE_INTEGER;
      return aExp - bExp || a.createdAt.getTime() - b.createdAt.getTime();
    });
    ledgerEntries.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    payments.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    documents.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    jobs.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    notifications.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    tickets.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const ticketIds = tickets.map((t) => t._id);
    const publicMessages = [];
    for (let i = 0; i < ticketIds.length; i += batchSize) {
      const chunkIds = ticketIds.slice(i, i + batchSize);
      const chunkMessages = await fetchAllCursorBatched(
        (afterId, limit) =>
          SupportMessageModel.find({
            ticketId: { $in: chunkIds },
            isInternalNote: false,
            ...(afterId ? { _id: { $gt: afterId } } : {})
          })
            .sort({ _id: 1 })
            .limit(limit),
        batchSize
      );
      publicMessages.push(...chunkMessages);
    }
    publicMessages.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    const messagesByTicket = new Map<string, typeof publicMessages>();
    for (const msg of publicMessages) {
      const key = msg.ticketId.toString();
      const arr = messagesByTicket.get(key) ?? [];
      arr.push(msg);
      messagesByTicket.set(key, arr);
    }

    const resultTextByJob = new Map(results.map((r) => [r.jobId, r.humanizedText]));

    await AuditLogModel.create({
      actorId: userId,
      actorRole: user.role === "admin" ? "admin" : "user",
      action: "privacy.data.exported",
      targetType: "User",
      targetId: userId.toString(),
      reason: "User-initiated DPDP personal data export",
      metadata: {
        documentsCount: documents.length,
        jobsCount: jobs.length,
        creditGrantsCount: creditGrants.length,
        ticketsCount: tickets.length
      },
      ipAddress
    });

    return {
      exportedAt: new Date().toISOString(),
      retentionNotice: RETENTION_NOTICE,
      exportMetadata: {
        complete: true,
        batchSize,
        truncatedCategories: [],
        counts: {
          sessions: sessions.length,
          plans: plans.length,
          creditGrants: creditGrants.length,
          creditLedger: ledgerEntries.length,
          payments: payments.length,
          documents: documents.length,
          humanizationJobs: jobs.length,
          notifications: notifications.length,
          supportTickets: tickets.length
        }
      },
      profile: {
        ...toAuthUserDto(user),
        acceptedTermsAt: user.acceptedTermsAt.toISOString(),
        lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
        notificationPreferences: {
          emailProduct: user.notificationPreferences?.emailProduct ?? true,
          emailBilling: user.notificationPreferences?.emailBilling ?? true,
          inAppAll: user.notificationPreferences?.inAppAll ?? true
        }
      },
      sessions: sessions.map((s) => toSessionDto(s, currentSessionId.toString())),
      plans: plans.map(toUserPlanDto),
      creditWallet: wallet ? toCreditWalletDto(wallet) : null,
      creditGrants: creditGrants.map(toCreditGrantExportDto),
      creditLedger: ledgerEntries.map(toCreditLedgerEntryDto),
      payments: payments.map(toPaymentDto),
      documents: documents.map(toSavedDocumentDto),
      humanizationJobs: jobs.map((j) => ({
        ...toHumanizationJobDto(j),
        inputText: j.inputText && j.inputText !== "[DELETED]" ? j.inputText : null,
        humanizedText: resultTextByJob.get(j.jobId) ?? null
      })),
      notifications: notifications.map(toNotificationDto),
      supportTickets: tickets.map((t) => ({
        ticket: toSupportTicketDto(t),
        messages: (messagesByTicket.get(t._id.toString()) ?? []).map(toSupportMessageDto)
      })),
      deletionRequest: latestDeletion ? toDeletionRequestDto(latestDeletion) : null
    };
  }

  async getLatestDeletionRequest(userId: Types.ObjectId): Promise<DeletionRequestDto | null> {
    const doc = await DeletionRequestModel.findOne({ userId }).sort({ createdAt: -1 });
    return doc ? toDeletionRequestDto(doc) : null;
  }

  async requestAccountDeletion(
    userId: Types.ObjectId,
    input: CreateDeletionRequestInput,
    ipAddress: string | null
  ): Promise<DeletionRequestDto> {
    const userWithHash = await UserModel.findById(userId).select("+passwordHash");
    if (!userWithHash) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    }

    const passwordValid = await verifyPassword(userWithHash.passwordHash, input.password);
    if (!passwordValid) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid password.");
    }

    const dto = await withMongoTransaction(async (session) => {
      const existing = await DeletionRequestModel.findOne({
        userId,
        status: { $in: ["requested", "processing"] }
      }).session(session);
      if (existing) {
        return toDeletionRequestDto(existing);
      }

      const now = new Date();
      const [created] = await DeletionRequestModel.create(
        [
          {
            userId,
            status: "requested",
            reason: input.reason ?? null,
            scheduledFor: now
          }
        ],
        { session }
      );

      await UserModel.updateOne(
        { _id: userId },
        { $set: { status: "pending_deletion" } },
        { session }
      );

      const revokeResult = await SessionModel.updateMany(
        { userId, revokedAt: null },
        { $set: { revokedAt: now } }
      ).session(session);

      await AuditLogModel.create(
        [
          {
            actorId: userId,
            actorRole: userWithHash.role === "admin" ? "admin" : "user",
            action: "privacy.deletion.requested",
            targetType: "DeletionRequest",
            targetId: created!._id.toString(),
            reason: input.reason ?? "User-initiated DPDP account deletion",
            metadata: {
              sessionsRevoked: revokeResult.modifiedCount
            },
            ipAddress
          }
        ],
        { session }
      );

      return toDeletionRequestDto(created!);
    });

    if (this.enqueueAccountDeletion) {
      try {
        await this.enqueueAccountDeletion({
          deletionRequestId: dto.id,
          userId: userId.toString()
        });
      } catch (err) {
        console.error("[privacy] account-deletion enqueue deferred to worker sweeper:", err);
      }
    }

    return dto;
  }
}
