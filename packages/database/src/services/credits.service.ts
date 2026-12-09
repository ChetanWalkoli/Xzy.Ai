import type { ClientSession, Types } from "mongoose";
import type {
  CreditBucket,
  CreditLedgerEntryDto,
  CreditReservationDto,
  CreditSummaryDto,
  CreditTransactionType,
  CreditWalletDto
} from "@xzy/shared-types";
import type { AdminCreditAdjustInput, CreditHistoryQuery } from "@xzy/validation";
import { withMongoTransaction } from "../index.js";
import { AuditLogModel } from "../models/audit-log.model.js";
import { CreditLedgerModel, toCreditLedgerEntryDto } from "../models/credit-ledger.model.js";
import {
  CreditReservationModel,
  toCreditReservationDto
} from "../models/credit-reservation.model.js";
import {
  CreditWalletModel,
  toCreditWalletDto,
  type CreditWalletDocument
} from "../models/credit-wallet.model.js";
import { UserModel } from "../models/user.model.js";
import { UserPlanModel, toUserPlanDto } from "../models/user-plan.model.js";

export class CreditServiceError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "CreditServiceError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface GrantCreditsOptions {
  bucket: "plan" | "promo";
  type: Extract<CreditTransactionType, "PLAN_GRANT" | "PROMOTIONAL_GRANT" | "ADMIN_ADJUSTMENT">;
  referenceType: string;
  referenceId: string;
  description: string;
  expiresAt?: Date | null;
  actorId?: Types.ObjectId | null;
  metadata?: Record<string, unknown>;
}

export interface ReserveCreditsOptions {
  referenceType: string;
  referenceId: string;
  ttlMinutes?: number;
}

export interface CreditsServiceConfig {
  creditRolloverEnabled: boolean;
}

export class CreditsService {
  constructor(private readonly config: CreditsServiceConfig = { creditRolloverEnabled: false }) {}

  private async getOrCreateWalletDoc(
    userId: Types.ObjectId | string,
    session?: ClientSession
  ): Promise<CreditWalletDocument> {
    const query = CreditWalletModel.findOneAndUpdate(
      { userId },
      {
        $setOnInsert: {
          userId,
          planCredits: 0,
          planCreditsExpiresAt: null,
          promoCredits: 0,
          reservedPlanCredits: 0,
          reservedPromoCredits: 0,
          availableCredits: 0,
          reservedCredits: 0,
          lifetimeEarned: 0,
          lifetimeConsumed: 0
        }
      },
      { upsert: true, new: true }
    );
    if (session) {
      query.session(session);
    }
    const wallet = await query;
    if (!wallet) {
      throw new CreditServiceError(500, "WALLET_INIT_FAILED", "Failed to initialize credit wallet.");
    }
    return wallet;
  }

  private async expirePlanCreditsIfNeeded(
    wallet: CreditWalletDocument,
    session: ClientSession
  ): Promise<CreditWalletDocument> {
    if (this.config.creditRolloverEnabled) {
      return wallet;
    }

    const now = new Date();
    if (
      wallet.planCredits > 0 &&
      wallet.planCreditsExpiresAt &&
      wallet.planCreditsExpiresAt <= now
    ) {
      const expiredAmount = wallet.planCredits;
      const expiredAtMs = wallet.planCreditsExpiresAt.getTime();
      const updated = await CreditWalletModel.findOneAndUpdate(
        { _id: wallet._id, planCredits: expiredAmount },
        {
          $set: {
            planCredits: 0,
            planCreditsExpiresAt: null,
            availableCredits: wallet.promoCredits
          }
        },
        { new: true, session }
      );

      if (updated) {
        const idempotencyKey = `expire:${wallet._id.toString()}:${expiredAtMs}`;
        const existingLedger = await CreditLedgerModel.findOne({ idempotencyKey }).session(session);
        if (!existingLedger) {
          await CreditLedgerModel.create(
            [
              {
                userId: wallet.userId,
                walletId: wallet._id,
                type: "EXPIRATION",
                bucket: "plan",
                amount: -expiredAmount,
                balanceAfter: updated.availableCredits,
                referenceType: "system",
                referenceId: wallet._id.toString(),
                idempotencyKey,
                description: "Expired unused 30-day plan credits"
              }
            ],
            { session }
          );
        }
        return updated;
      }
    }

    return wallet;
  }

  async getWallet(userId: Types.ObjectId | string): Promise<CreditWalletDto> {
    const wallet = await withMongoTransaction(async (session) => {
      const doc = await this.getOrCreateWalletDoc(userId, session);
      return this.expirePlanCreditsIfNeeded(doc, session);
    });
    return toCreditWalletDto(wallet);
  }

  async grantCredits(
    userId: Types.ObjectId | string,
    amount: number,
    opts: GrantCreditsOptions,
    idempotencyKey: string,
    externalSession?: ClientSession
  ): Promise<CreditWalletDto> {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new CreditServiceError(
        400,
        "INVALID_CREDIT_AMOUNT",
        "Credit grant amount must be a positive integer."
      );
    }

    const run = async (session: ClientSession): Promise<CreditWalletDocument> => {
      const existing = await CreditLedgerModel.findOne({ idempotencyKey }).session(session);
      const wallet = await this.getOrCreateWalletDoc(userId, session);
      if (existing) {
        return wallet;
      }

      const incFields: Record<string, number> = {
        availableCredits: amount,
        lifetimeEarned: amount
      };
      if (opts.bucket === "plan") {
        incFields.planCredits = amount;
      } else {
        incFields.promoCredits = amount;
      }

      const setFields: Record<string, unknown> = {};
      if (opts.bucket === "plan" && opts.expiresAt !== undefined) {
        setFields.planCreditsExpiresAt = opts.expiresAt;
      }

      const updated = await CreditWalletModel.findOneAndUpdate(
        { _id: wallet._id },
        {
          $inc: incFields,
          ...(Object.keys(setFields).length > 0 ? { $set: setFields } : {})
        },
        { new: true, session }
      );
      if (!updated) {
        throw new CreditServiceError(500, "WALLET_UPDATE_FAILED", "Failed to update credit wallet.");
      }

      await CreditLedgerModel.create(
        [
          {
            userId: updated.userId,
            walletId: updated._id,
            type: opts.type,
            bucket: opts.bucket,
            amount,
            balanceAfter: updated.availableCredits,
            referenceType: opts.referenceType,
            referenceId: opts.referenceId,
            idempotencyKey,
            actorId: opts.actorId ?? null,
            description: opts.description,
            metadata: opts.metadata ?? {}
          }
        ],
        { session }
      );

      return updated;
    };

    const walletDoc = externalSession ? await run(externalSession) : await withMongoTransaction(run);
    return toCreditWalletDto(walletDoc);
  }

  async reserveCredits(
    userId: Types.ObjectId | string,
    amount: number,
    opts: ReserveCreditsOptions,
    idempotencyKey: string,
    externalSession?: ClientSession
  ): Promise<{ reservation: CreditReservationDto; wallet: CreditWalletDto }> {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new CreditServiceError(
        400,
        "INVALID_CREDIT_AMOUNT",
        "Reservation amount must be a positive integer."
      );
    }

    const run = async (
      session: ClientSession
    ): Promise<{ reservation: CreditReservationDto; wallet: CreditWalletDto }> => {
      const existingRes = await CreditReservationModel.findOne({
        userId,
        idempotencyKey
      }).session(session);
      if (existingRes) {
        const wallet = await this.getOrCreateWalletDoc(userId, session);
        return {
          reservation: toCreditReservationDto(existingRes),
          wallet: toCreditWalletDto(wallet)
        };
      }

      let wallet = await this.getOrCreateWalletDoc(userId, session);
      wallet = await this.expirePlanCreditsIfNeeded(wallet, session);

      if (wallet.availableCredits < amount) {
        throw new CreditServiceError(402, "INSUFFICIENT_CREDITS", "Not enough available credits.");
      }

      const fromPlan = Math.min(wallet.planCredits, amount);
      const fromPromo = amount - fromPlan;

      const updatedWallet = await CreditWalletModel.findOneAndUpdate(
        {
          _id: wallet._id,
          planCredits: { $gte: fromPlan },
          promoCredits: { $gte: fromPromo },
          availableCredits: { $gte: amount }
        },
        {
          $inc: {
            planCredits: -fromPlan,
            promoCredits: -fromPromo,
            availableCredits: -amount,
            reservedPlanCredits: fromPlan,
            reservedPromoCredits: fromPromo,
            reservedCredits: amount
          }
        },
        { new: true, session }
      );

      if (!updatedWallet) {
        throw new CreditServiceError(402, "INSUFFICIENT_CREDITS", "Not enough available credits.");
      }

      const now = new Date();
      const ttlMs = (opts.ttlMinutes ?? 10) * 60 * 1000;

      const [reservation] = await CreditReservationModel.create(
        [
          {
            userId: updatedWallet.userId,
            walletId: updatedWallet._id,
            amount,
            reservedFromPlan: fromPlan,
            reservedFromPromo: fromPromo,
            status: "RESERVED",
            referenceType: opts.referenceType,
            referenceId: opts.referenceId,
            idempotencyKey,
            reservedAt: now,
            expiresAt: new Date(now.getTime() + ttlMs)
          }
        ],
        { session }
      );

      const bucket: CreditBucket =
        fromPlan > 0 && fromPromo > 0 ? "mixed" : fromPlan > 0 ? "plan" : "promo";

      await CreditLedgerModel.create(
        [
          {
            userId: updatedWallet.userId,
            walletId: updatedWallet._id,
            type: "RESERVATION",
            bucket,
            amount: -amount,
            balanceAfter: updatedWallet.availableCredits,
            referenceType: "reservation",
            referenceId: reservation!._id.toString(),
            idempotencyKey: `res:${updatedWallet.userId.toString()}:${idempotencyKey}`,
            description: `Reserved ${amount} credits for ${opts.referenceType}:${opts.referenceId}`,
            metadata: { fromPlan, fromPromo }
          }
        ],
        { session }
      );

      return {
        reservation: toCreditReservationDto(reservation!),
        wallet: toCreditWalletDto(updatedWallet)
      };
    };

    return externalSession ? run(externalSession) : withMongoTransaction(run);
  }

  async finalizeReservation(
    reservationId: string,
    externalSession?: ClientSession
  ): Promise<{ reservation: CreditReservationDto; wallet: CreditWalletDto }> {
    const run = async (
      session: ClientSession
    ): Promise<{ reservation: CreditReservationDto; wallet: CreditWalletDto }> => {
      const current = await CreditReservationModel.findById(reservationId).session(session);
      if (!current) {
        throw new CreditServiceError(404, "RESERVATION_NOT_FOUND", "Credit reservation not found.");
      }

      if (current.status === "FINALIZED") {
        const wallet = await this.getOrCreateWalletDoc(current.userId, session);
        return {
          reservation: toCreditReservationDto(current),
          wallet: toCreditWalletDto(wallet)
        };
      }

      if (current.status !== "RESERVED") {
        throw new CreditServiceError(
          409,
          "INVALID_RESERVATION_STATE",
          `Cannot finalize reservation in ${current.status} state.`
        );
      }

      const now = new Date();
      const updatedRes = await CreditReservationModel.findOneAndUpdate(
        { _id: current._id, status: "RESERVED" },
        { $set: { status: "FINALIZED", finalizedAt: now } },
        { new: true, session }
      );
      if (!updatedRes) {
        throw new CreditServiceError(
          409,
          "INVALID_RESERVATION_STATE",
          "Reservation state changed concurrently."
        );
      }

      const updatedWallet = await CreditWalletModel.findOneAndUpdate(
        {
          _id: current.walletId,
          reservedPlanCredits: { $gte: current.reservedFromPlan },
          reservedPromoCredits: { $gte: current.reservedFromPromo },
          reservedCredits: { $gte: current.amount }
        },
        {
          $inc: {
            reservedPlanCredits: -current.reservedFromPlan,
            reservedPromoCredits: -current.reservedFromPromo,
            reservedCredits: -current.amount,
            lifetimeConsumed: current.amount
          }
        },
        { new: true, session }
      );

      if (!updatedWallet) {
        throw new CreditServiceError(
          500,
          "WALLET_INVARIANT_ERROR",
          "Reserved credits mismatch during finalization."
        );
      }

      const bucket: CreditBucket =
        current.reservedFromPlan > 0 && current.reservedFromPromo > 0
          ? "mixed"
          : current.reservedFromPlan > 0
            ? "plan"
            : "promo";

      await CreditLedgerModel.create(
        [
          {
            userId: current.userId,
            walletId: current.walletId,
            type: "CONSUMPTION",
            bucket,
            amount: 0,
            balanceAfter: updatedWallet.availableCredits,
            referenceType: "reservation",
            referenceId: current._id.toString(),
            idempotencyKey: `finalize:${current._id.toString()}`,
            description: `Finalized ${current.amount} reserved credits`,
            metadata: { consumedCredits: current.amount }
          }
        ],
        { session }
      );

      return {
        reservation: toCreditReservationDto(updatedRes),
        wallet: toCreditWalletDto(updatedWallet)
      };
    };

    return externalSession ? run(externalSession) : withMongoTransaction(run);
  }

  private async releaseReservation(
    reservationId: string,
    targetStatus: "REFUNDED" | "EXPIRED",
    reason: string,
    externalSession?: ClientSession
  ): Promise<{ reservation: CreditReservationDto; wallet: CreditWalletDto }> {
    const run = async (
      session: ClientSession
    ): Promise<{ reservation: CreditReservationDto; wallet: CreditWalletDto }> => {
      const current = await CreditReservationModel.findById(reservationId).session(session);
      if (!current) {
        throw new CreditServiceError(404, "RESERVATION_NOT_FOUND", "Credit reservation not found.");
      }

      if (current.status === targetStatus) {
        const wallet = await this.getOrCreateWalletDoc(current.userId, session);
        return {
          reservation: toCreditReservationDto(current),
          wallet: toCreditWalletDto(wallet)
        };
      }

      if (current.status !== "RESERVED") {
        throw new CreditServiceError(
          409,
          "INVALID_RESERVATION_STATE",
          `Cannot transition reservation from ${current.status} to ${targetStatus}.`
        );
      }

      const now = new Date();
      const updatedRes = await CreditReservationModel.findOneAndUpdate(
        { _id: current._id, status: "RESERVED" },
        { $set: { status: targetStatus, refundedAt: now } },
        { new: true, session }
      );
      if (!updatedRes) {
        throw new CreditServiceError(
          409,
          "INVALID_RESERVATION_STATE",
          "Reservation state changed concurrently."
        );
      }

      const updatedWallet = await CreditWalletModel.findOneAndUpdate(
        {
          _id: current.walletId,
          reservedPlanCredits: { $gte: current.reservedFromPlan },
          reservedPromoCredits: { $gte: current.reservedFromPromo },
          reservedCredits: { $gte: current.amount }
        },
        {
          $inc: {
            planCredits: current.reservedFromPlan,
            promoCredits: current.reservedFromPromo,
            availableCredits: current.amount,
            reservedPlanCredits: -current.reservedFromPlan,
            reservedPromoCredits: -current.reservedFromPromo,
            reservedCredits: -current.amount
          }
        },
        { new: true, session }
      );

      if (!updatedWallet) {
        throw new CreditServiceError(
          500,
          "WALLET_INVARIANT_ERROR",
          "Reserved credits mismatch during refund."
        );
      }

      const bucket: CreditBucket =
        current.reservedFromPlan > 0 && current.reservedFromPromo > 0
          ? "mixed"
          : current.reservedFromPlan > 0
            ? "plan"
            : "promo";

      await CreditLedgerModel.create(
        [
          {
            userId: current.userId,
            walletId: current.walletId,
            type: "REFUND",
            bucket,
            amount: current.amount,
            balanceAfter: updatedWallet.availableCredits,
            referenceType: "reservation",
            referenceId: current._id.toString(),
            idempotencyKey: `release:${current._id.toString()}`,
            description: reason,
            metadata: { targetStatus }
          }
        ],
        { session }
      );

      return {
        reservation: toCreditReservationDto(updatedRes),
        wallet: toCreditWalletDto(updatedWallet)
      };
    };

    return externalSession ? run(externalSession) : withMongoTransaction(run);
  }

  async refundReservation(
    reservationId: string,
    reason = "Refunded reserved credits",
    externalSession?: ClientSession
  ): Promise<{ reservation: CreditReservationDto; wallet: CreditWalletDto }> {
    return this.releaseReservation(reservationId, "REFUNDED", reason, externalSession);
  }

  async expireReservation(
    reservationId: string,
    externalSession?: ClientSession
  ): Promise<{ reservation: CreditReservationDto; wallet: CreditWalletDto }> {
    return this.releaseReservation(
      reservationId,
      "EXPIRED",
      "Expired stale credit reservation",
      externalSession
    );
  }

  async getCreditHistory(
    userId: Types.ObjectId | string,
    query: CreditHistoryQuery
  ): Promise<{ entries: CreditLedgerEntryDto[]; total: number }> {
    const filter: Record<string, unknown> = { userId };
    if (query.type) {
      filter.type = query.type;
    }

    const skip = (query.page - 1) * query.limit;
    const sortDir = query.sortOrder === "asc" ? 1 : -1;

    const [docs, total] = await Promise.all([
      CreditLedgerModel.find(filter)
        .sort({ createdAt: sortDir, _id: sortDir })
        .skip(skip)
        .limit(query.limit),
      CreditLedgerModel.countDocuments(filter)
    ]);

    return {
      entries: docs.map(toCreditLedgerEntryDto),
      total
    };
  }

  async getCreditSummary(userId: Types.ObjectId | string): Promise<CreditSummaryDto> {
    const [wallet, activePlanDoc, activeReservationsCount] = await Promise.all([
      this.getWallet(userId),
      UserPlanModel.findOne({ userId, status: "active" }),
      CreditReservationModel.countDocuments({ userId, status: "RESERVED" })
    ]);

    return {
      wallet,
      activePlan: activePlanDoc ? toUserPlanDto(activePlanDoc) : null,
      activeReservationsCount
    };
  }

  async adjustCreditsAdmin(
    adminId: Types.ObjectId,
    input: AdminCreditAdjustInput,
    ipAddress: string | null
  ): Promise<CreditWalletDto> {
    return withMongoTransaction(async (session) => {
      const targetUser = await UserModel.findById(input.userId).session(session);
      if (!targetUser || targetUser.status === "anonymized") {
        throw new CreditServiceError(404, "USER_NOT_FOUND", "Target user not found.");
      }

      const idempotencyKey = `admin:${input.idempotencyKey}`;
      const existing = await CreditLedgerModel.findOne({ idempotencyKey }).session(session);
      let wallet = await this.getOrCreateWalletDoc(targetUser._id, session);
      if (existing) {
        return toCreditWalletDto(wallet);
      }

      wallet = await this.expirePlanCreditsIfNeeded(wallet, session);

      if (input.amount < 0) {
        const deduct = Math.abs(input.amount);
        if (wallet.availableCredits < deduct) {
          throw new CreditServiceError(
            400,
            "INSUFFICIENT_CREDITS",
            "Adjustment would result in a negative credit balance."
          );
        }

        const fromBucket =
          input.bucket === "plan"
            ? Math.min(wallet.planCredits, deduct)
            : Math.min(wallet.promoCredits, deduct);
        const remainder = deduct - fromBucket;
        const fromPlan = input.bucket === "plan" ? fromBucket : remainder;
        const fromPromo = input.bucket === "promo" ? fromBucket : remainder;

        const updated = await CreditWalletModel.findOneAndUpdate(
          {
            _id: wallet._id,
            planCredits: { $gte: fromPlan },
            promoCredits: { $gte: fromPromo },
            availableCredits: { $gte: deduct }
          },
          {
            $inc: {
              planCredits: -fromPlan,
              promoCredits: -fromPromo,
              availableCredits: -deduct
            }
          },
          { new: true, session }
        );
        if (!updated) {
          throw new CreditServiceError(
            400,
            "INSUFFICIENT_CREDITS",
            "Insufficient balance for deduction."
          );
        }
        wallet = updated;
      } else {
        const incFields: Record<string, number> = {
          availableCredits: input.amount,
          lifetimeEarned: input.amount
        };
        if (input.bucket === "plan") {
          incFields.planCredits = input.amount;
        } else {
          incFields.promoCredits = input.amount;
        }
        const updated = await CreditWalletModel.findOneAndUpdate(
          { _id: wallet._id },
          { $inc: incFields },
          { new: true, session }
        );
        wallet = updated!;
      }

      await CreditLedgerModel.create(
        [
          {
            userId: wallet.userId,
            walletId: wallet._id,
            type: "ADMIN_ADJUSTMENT",
            bucket: input.bucket,
            amount: input.amount,
            balanceAfter: wallet.availableCredits,
            referenceType: "admin",
            referenceId: adminId.toString(),
            idempotencyKey,
            actorId: adminId,
            description: input.reason
          }
        ],
        { session }
      );

      await AuditLogModel.create(
        [
          {
            actorId: adminId,
            actorRole: "admin",
            action: "admin.credits.adjust",
            targetType: "creditWallet",
            targetId: wallet._id.toString(),
            reason: input.reason,
            metadata: {
              targetUserId: targetUser._id.toString(),
              amount: input.amount,
              bucket: input.bucket,
              newBalance: wallet.availableCredits
            },
            ipAddress
          }
        ],
        { session }
      );

      return toCreditWalletDto(wallet);
    });
  }
}
