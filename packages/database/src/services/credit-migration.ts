import { CreditGrantModel } from "../models/credit-grant.model.js";
import { CreditWalletModel } from "../models/credit-wallet.model.js";
import { withMongoTransaction } from "../index.js";

export interface BackfillCreditsOptions {
  dryRun?: boolean;
}

export interface BackfillCreditsResult {
  dryRun: boolean;
  walletsInspected: number;
  walletsRequiringBackfill: number;
  walletsSkipped: number;
  existingGrantsDetected: number;
  missingPlanCredits: number;
  missingPromoCredits: number;
  planGrantsCreated: number;
  promoGrantsCreated: number;
  totalCreditsBackfilled: number;
}

/**
 * Safely backfills CreditGrant records for legacy wallets that hold aggregate
 * planCredits or promoCredits without corresponding CreditGrant documents.
 *
 * - Defaults to dryRun = true (non-destructive).
 * - Never modifies wallet balances or CreditLedger entries.
 * - Preserves existing planCreditsExpiresAt when known; never invents an expiry.
 * - Uses deterministic idempotency keys so reruns are completely safe.
 */
export async function backfillLegacyCreditGrants(
  options: BackfillCreditsOptions = {}
): Promise<BackfillCreditsResult> {
  const dryRun = options.dryRun ?? false;
  const wallets = await CreditWalletModel.find({});
  const existingGrantsDetected = await CreditGrantModel.countDocuments({});

  let walletsRequiringBackfill = 0;
  let walletsSkipped = 0;
  let missingPlanCredits = 0;
  let missingPromoCredits = 0;
  let planGrantsCreated = 0;
  let promoGrantsCreated = 0;
  let totalCreditsBackfilled = 0;

  for (const wallet of wallets) {
    if (dryRun) {
      const activeGrants = await CreditGrantModel.find({
        userId: wallet.userId,
        status: "ACTIVE",
        remainingAmount: { $gt: 0 }
      });
      const trackedPlan = activeGrants
        .filter((g) => g.bucket === "plan")
        .reduce((sum, g) => sum + g.remainingAmount, 0);
      const trackedPromo = activeGrants
        .filter((g) => g.bucket === "promo")
        .reduce((sum, g) => sum + g.remainingAmount, 0);

      const missingPlan = Math.max(0, wallet.planCredits - trackedPlan);
      const missingPromo = Math.max(0, wallet.promoCredits - trackedPromo);
      const planKey = `legacy-backfill:plan:${wallet._id.toString()}`;
      const promoKey = `legacy-backfill:promo:${wallet._id.toString()}`;

      let needsBackfill = false;
      if (missingPlan > 0 && !(await CreditGrantModel.exists({ idempotencyKey: planKey }))) {
        needsBackfill = true;
        missingPlanCredits += missingPlan;
        planGrantsCreated += 1;
        totalCreditsBackfilled += missingPlan;
      }
      if (missingPromo > 0 && !(await CreditGrantModel.exists({ idempotencyKey: promoKey }))) {
        needsBackfill = true;
        missingPromoCredits += missingPromo;
        promoGrantsCreated += 1;
        totalCreditsBackfilled += missingPromo;
      }

      if (needsBackfill) {
        walletsRequiringBackfill += 1;
      } else {
        walletsSkipped += 1;
      }
      continue;
    }

    await withMongoTransaction(async (session) => {
      const freshWallet = await CreditWalletModel.findById(wallet._id).session(session);
      if (!freshWallet) {
        walletsSkipped += 1;
        return;
      }

      const activeGrants = await CreditGrantModel.find({
        userId: freshWallet.userId,
        status: "ACTIVE",
        remainingAmount: { $gt: 0 }
      }).session(session);

      const trackedPlan = activeGrants
        .filter((g) => g.bucket === "plan")
        .reduce((sum, g) => sum + g.remainingAmount, 0);
      const trackedPromo = activeGrants
        .filter((g) => g.bucket === "promo")
        .reduce((sum, g) => sum + g.remainingAmount, 0);

      const missingPlan = Math.max(0, freshWallet.planCredits - trackedPlan);
      const missingPromo = Math.max(0, freshWallet.promoCredits - trackedPromo);
      let walletChanged = false;

      if (missingPlan > 0) {
        const key = `legacy-backfill:plan:${freshWallet._id.toString()}`;
        const existing = await CreditGrantModel.findOne({ idempotencyKey: key }).session(session);
        if (!existing) {
          missingPlanCredits += missingPlan;
          await CreditGrantModel.create(
            [
              {
                userId: freshWallet.userId,
                walletId: freshWallet._id,
                bucket: "plan",
                sourceType: "PLAN_GRANT",
                referenceType: "migration",
                referenceId: freshWallet._id.toString(),
                idempotencyKey: key,
                initialAmount: missingPlan,
                remainingAmount: missingPlan,
                expiresAt: freshWallet.planCreditsExpiresAt ?? null,
                status: "ACTIVE"
              }
            ],
            { session }
          );
          planGrantsCreated += 1;
          totalCreditsBackfilled += missingPlan;
          walletChanged = true;
        }
      }

      if (missingPromo > 0) {
        const key = `legacy-backfill:promo:${freshWallet._id.toString()}`;
        const existing = await CreditGrantModel.findOne({ idempotencyKey: key }).session(session);
        if (!existing) {
          missingPromoCredits += missingPromo;
          await CreditGrantModel.create(
            [
              {
                userId: freshWallet.userId,
                walletId: freshWallet._id,
                bucket: "promo",
                sourceType: "PROMOTIONAL_GRANT",
                referenceType: "migration",
                referenceId: freshWallet._id.toString(),
                idempotencyKey: key,
                initialAmount: missingPromo,
                remainingAmount: missingPromo,
                expiresAt: null,
                status: "ACTIVE"
              }
            ],
            { session }
          );
          promoGrantsCreated += 1;
          totalCreditsBackfilled += missingPromo;
          walletChanged = true;
        }
      }

      if (walletChanged) {
        walletsRequiringBackfill += 1;
      } else {
        walletsSkipped += 1;
      }
    });
  }

  return {
    dryRun,
    walletsInspected: wallets.length,
    walletsRequiringBackfill,
    walletsSkipped,
    existingGrantsDetected,
    missingPlanCredits,
    missingPromoCredits,
    planGrantsCreated,
    promoGrantsCreated,
    totalCreditsBackfilled
  };
}
