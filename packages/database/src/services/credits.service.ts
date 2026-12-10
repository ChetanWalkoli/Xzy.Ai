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
import { CreditGrantModel, type CreditGrantDocument } from "../models/credit-grant.model.js";
import { CreditLedgerModel, toCreditLedgerEntryDto } from "../models/credit-ledger.model.js";
import {
  CreditReservationModel,
  toCreditReservationDto,
  type CreditReservationAllocation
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

  private async syncNextPlanExpiry(
    walletId: Types.ObjectId,
    userId: Types.ObjectId,
    session: ClientSession
  ): Promise<Date | null> {
    const earliest = await CreditGrantModel.findOne({
      userId,
      bucket: "plan",
      status: "ACTIVE",
      remainingAmount: { $gt: 0 },
      expiresAt: { $ne: null }
    })
      .sort({ expiresAt: 1, createdAt: 1, _id: 1 })
      .session(session);

    if (earliest?.expiresAt) {
      await CreditWalletModel.updateOne(
        { _id: walletId },
        { $set: { planCreditsExpiresAt: earliest.expiresAt } },
        { session }
      );
      return earliest.expiresAt;
    }

    // Preserve legacy wallet expiry when untracked legacy planCredits remain
    const walletDoc = await CreditWalletModel.findById(walletId).session(session);
    if (walletDoc && walletDoc.planCredits > 0 && walletDoc.planCreditsExpiresAt) {
      const activePlanGrants = await CreditGrantModel.find({
        userId,
        bucket: "plan",
        status: "ACTIVE",
        remainingAmount: { $gt: 0 }
      }).session(session);
      const trackedSum = activePlanGrants.reduce((sum, g) => sum + g.remainingAmount, 0);
      if (walletDoc.planCredits > trackedSum) {
        return walletDoc.planCreditsExpiresAt;
      }
    }

    await CreditWalletModel.updateOne(
      { _id: walletId },
      { $set: { planCreditsExpiresAt: null } },
      { session }
    );
    return null;
  }

  private async listFefoEligibleGrants(
    userId: Types.ObjectId | string,
    bucket: "plan" | "promo",
    now: Date,
    session: ClientSession
  ): Promise<CreditGrantDocument[]> {
    const grants = await CreditGrantModel.find({
      userId,
      bucket,
      status: "ACTIVE",
      remainingAmount: { $gt: 0 },
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }]
    }).session(session);

    return grants.sort((a, b) => {
      if (a.expiresAt && b.expiresAt) {
        const diff = a.expiresAt.getTime() - b.expiresAt.getTime();
        if (diff !== 0) return diff;
      } else if (a.expiresAt && !b.expiresAt) {
        return -1;
      } else if (!a.expiresAt && b.expiresAt) {
        return 1;
      }
      const createdDiff = a.createdAt.getTime() - b.createdAt.getTime();
      if (createdDiff !== 0) return createdDiff;
      return a._id.toString().localeCompare(b._id.toString());
    });
  }

  private async allocateFromGrants(
    userId: Types.ObjectId | string,
    bucket: "plan" | "promo",
    needed: number,
    now: Date,
    session: ClientSession
  ): Promise<{ taken: number; allocations: CreditReservationAllocation[] }> {
    if (needed <= 0) {
      return { taken: 0, allocations: [] };
    }
    const grants = await this.listFefoEligibleGrants(userId, bucket, now, session);
    let remainingToTake = needed;
    const allocations: CreditReservationAllocation[] = [];

    for (const grant of grants) {
      if (remainingToTake <= 0) break;
      const take = Math.min(grant.remainingAmount, remainingToTake);
      if (take <= 0) continue;

      const updated = await CreditGrantModel.findOneAndUpdate(
        { _id: grant._id, status: "ACTIVE", remainingAmount: { $gte: take } },
        { $inc: { remainingAmount: -take, reservedAmount: take } },
        { new: true, session }
      );
      if (!updated) {
        throw new CreditServiceError(409, "CONCURRENT_CREDIT_UPDATE", "Grant balance changed.");
      }

      allocations.push({ grantId: grant._id, amount: take, bucket });
      remainingToTake -= take;
    }

    return { taken: needed - remainingToTake, allocations };
  }

  private async expirePlanCreditsIfNeeded(
    wallet: CreditWalletDocument,
    session: ClientSession
  ): Promise<CreditWalletDocument> {
    if (this.config.creditRolloverEnabled) {
      return wallet;
    }

    const now = new Date();
    const expiredGrants = await CreditGrantModel.find({
      userId: wallet.userId,
      bucket: "plan",
      status: "ACTIVE",
      expiresAt: { $ne: null, $lte: now },
      remainingAmount: { $gt: 0 }
    })
      .sort({ expiresAt: 1, createdAt: 1, _id: 1 })
      .session(session);

    if (expiredGrants.length > 0) {
      let totalExpired = 0;
      let runningAvailable = wallet.availableCredits;

      for (const grant of expiredGrants) {
        const amt = grant.remainingAmount;
        const updatedGrant = await CreditGrantModel.findOneAndUpdate(
          { _id: grant._id, status: "ACTIVE", remainingAmount: amt },
          {
            $set: { status: "EXPIRED", remainingAmount: 0 },
            $inc: { expiredAmount: amt }
          },
          { new: true, session }
        );
        if (!updatedGrant) continue;

        totalExpired += amt;
        runningAvailable = Math.max(0, runningAvailable - amt);

        const idempotencyKey = `expire-grant:${grant._id.toString()}`;
        const existingLedger = await CreditLedgerModel.findOne({ idempotencyKey }).session(session);
        if (!existingLedger) {
          await CreditLedgerModel.create(
            [
              {
                userId: wallet.userId,
                walletId: wallet._id,
                type: "EXPIRATION",
                bucket: "plan",
                amount: -amt,
                balanceAfter: runningAvailable,
                referenceType: "credit_grant",
                referenceId: grant._id.toString(),
                idempotencyKey,
                description: "Expired unused plan credit grant",
                metadata: {
                  grantId: grant._id.toString(),
                  expiredAt: grant.expiresAt?.toISOString() ?? null
                }
              }
            ],
            { session }
          );
        }
      }

      if (totalExpired > 0) {
        const updatedWallet = await CreditWalletModel.findOneAndUpdate(
          { _id: wallet._id, planCredits: { $gte: totalExpired }, availableCredits: { $gte: totalExpired } },
          {
            $inc: {
              planCredits: -totalExpired,
              availableCredits: -totalExpired
            }
          },
          { new: true, session }
        );
        if (updatedWallet) {
          const nextExpiry = await this.syncNextPlanExpiry(updatedWallet._id, updatedWallet.userId, session);
          updatedWallet.planCreditsExpiresAt = nextExpiry;
          return updatedWallet;
        }
      }
      return wallet;
    }

    // Legacy / direct-wallet fallback only for plan credits not backed by active CreditGrant docs
    if (
      wallet.planCredits > 0 &&
      wallet.planCreditsExpiresAt &&
      wallet.planCreditsExpiresAt <= now
    ) {
      const activePlanGrants = await CreditGrantModel.find({
        userId: wallet.userId,
        bucket: "plan",
        status: "ACTIVE",
        remainingAmount: { $gt: 0 }
      }).session(session);
      const activeGrantPlanSum = activePlanGrants.reduce((sum, g) => sum + g.remainingAmount, 0);
      const untrackedPlanCredits = Math.max(0, wallet.planCredits - activeGrantPlanSum);

      if (untrackedPlanCredits > 0) {
        const expiredAtMs = wallet.planCreditsExpiresAt.getTime();
        const nextExpiry = await this.syncNextPlanExpiry(wallet._id, wallet.userId, session);
        const updated = await CreditWalletModel.findOneAndUpdate(
          {
            _id: wallet._id,
            planCredits: { $gte: untrackedPlanCredits },
            availableCredits: { $gte: untrackedPlanCredits }
          },
          {
            $inc: {
              planCredits: -untrackedPlanCredits,
              availableCredits: -untrackedPlanCredits
            },
            $set: { planCreditsExpiresAt: nextExpiry }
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
                  amount: -untrackedPlanCredits,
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

      const updated = await CreditWalletModel.findOneAndUpdate(
        { _id: wallet._id },
        { $inc: incFields },
        { new: true, session }
      );
      if (!updated) {
        throw new CreditServiceError(500, "WALLET_UPDATE_FAILED", "Failed to update credit wallet.");
      }

      const [grantDoc] = await CreditGrantModel.create(
        [
          {
            userId: updated.userId,
            walletId: updated._id,
            bucket: opts.bucket,
            sourceType: opts.type,
            referenceType: opts.referenceType,
            referenceId: opts.referenceId,
            idempotencyKey,
            initialAmount: amount,
            remainingAmount: amount,
            expiresAt: opts.expiresAt ?? null,
            status: "ACTIVE"
          }
        ],
        { session }
      );

      if (opts.bucket === "plan") {
        const nextExpiry = await this.syncNextPlanExpiry(updated._id, updated.userId, session);
        updated.planCreditsExpiresAt = nextExpiry;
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
            metadata: {
              ...(opts.metadata ?? {}),
              grantId: grantDoc!._id.toString(),
              expiresAt: opts.expiresAt ? opts.expiresAt.toISOString() : null
            }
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

      const now = new Date();
      const targetPlan = Math.min(wallet.planCredits, amount);
      const targetPromo = amount - targetPlan;

      const planAlloc = await this.allocateFromGrants(
        wallet.userId,
        "plan",
        targetPlan,
        now,
        session
      );
      const promoAlloc = await this.allocateFromGrants(
        wallet.userId,
        "promo",
        targetPromo,
        now,
        session
      );

      // Preserve legacy wallet compatibility if a wallet had balances before grant records existed
      const fromPlan = targetPlan;
      const fromPromo = targetPromo;
      const allocations: CreditReservationAllocation[] = [
        ...planAlloc.allocations,
        ...promoAlloc.allocations
      ];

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

      if (fromPlan > 0) {
        const nextExpiry = await this.syncNextPlanExpiry(updatedWallet._id, updatedWallet.userId, session);
        updatedWallet.planCreditsExpiresAt = nextExpiry;
      }

      const ttlMs = (opts.ttlMinutes ?? 10) * 60 * 1000;

      const [reservation] = await CreditReservationModel.create(
        [
          {
            userId: updatedWallet.userId,
            walletId: updatedWallet._id,
            amount,
            reservedFromPlan: fromPlan,
            reservedFromPromo: fromPromo,
            allocations,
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

      if (current.allocations && current.allocations.length > 0) {
        for (const alloc of current.allocations) {
          const g = await CreditGrantModel.findOneAndUpdate(
            { _id: alloc.grantId, reservedAmount: { $gte: alloc.amount } },
            { $inc: { reservedAmount: -alloc.amount, consumedAmount: alloc.amount } },
            { new: true, session }
          );
          if (g && g.remainingAmount === 0 && g.reservedAmount === 0 && g.status === "ACTIVE") {
            await CreditGrantModel.updateOne(
              { _id: g._id },
              { $set: { status: "DEPLETED" } },
              { session }
            );
          }
        }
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

      if (current.allocations && current.allocations.length > 0) {
        for (const alloc of current.allocations) {
          const g = await CreditGrantModel.findOneAndUpdate(
            { _id: alloc.grantId, reservedAmount: { $gte: alloc.amount } },
            { $inc: { reservedAmount: -alloc.amount, remainingAmount: alloc.amount } },
            { new: true, session }
          );
          if (g && g.status === "DEPLETED" && g.remainingAmount > 0) {
            await CreditGrantModel.updateOne(
              { _id: g._id },
              { $set: { status: "ACTIVE" } },
              { session }
            );
          }
        }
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

      if (current.reservedFromPlan > 0) {
        const nextExpiry = await this.syncNextPlanExpiry(updatedWallet._id, updatedWallet.userId, session);
        updatedWallet.planCreditsExpiresAt = nextExpiry;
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

        const now = new Date();
        for (const [bkt, bktAmt] of [
          ["plan", fromPlan],
          ["promo", fromPromo]
        ] as const) {
          let rem = bktAmt;
          if (rem <= 0) continue;
          const grants = await this.listFefoEligibleGrants(wallet.userId, bkt, now, session);
          for (const g of grants) {
            if (rem <= 0) break;
            const take = Math.min(g.remainingAmount, rem);
            if (take <= 0) continue;
            const ug = await CreditGrantModel.findOneAndUpdate(
              { _id: g._id, remainingAmount: { $gte: take } },
              { $inc: { remainingAmount: -take } },
              { new: true, session }
            );
            if (ug && ug.remainingAmount === 0 && ug.reservedAmount === 0) {
              await CreditGrantModel.updateOne(
                { _id: ug._id },
                { $set: { status: "DEPLETED" } },
                { session }
              );
            }
            rem -= take;
          }
        }
        await this.syncNextPlanExpiry(wallet._id, wallet.userId, session);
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

        await CreditGrantModel.create(
          [
            {
              userId: wallet.userId,
              walletId: wallet._id,
              bucket: input.bucket,
              sourceType: "ADMIN_ADJUSTMENT",
              referenceType: "admin",
              referenceId: adminId.toString(),
              idempotencyKey,
              initialAmount: input.amount,
              remainingAmount: input.amount,
              expiresAt: null,
              status: "ACTIVE"
            }
          ],
          { session }
        );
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
