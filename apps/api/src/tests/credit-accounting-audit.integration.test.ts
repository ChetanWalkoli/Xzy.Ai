import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CreditGrantModel,
  CreditLedgerModel,
  CreditReservationModel,
  CreditWalletModel,
  CreditsService,
  UserModel,
  backfillLegacyCreditGrants,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_audit_test?replicaSet=rs0";

describe("Post ADR-014 Credit Accounting Migration, Invariants & Concurrency (Real MongoDB rs0)", () => {
  let creditsService: CreditsService;

  beforeAll(async () => {
    await connectDatabase(TEST_MONGO_URI);
  });

  afterAll(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditGrantModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      CreditReservationModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditGrantModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      CreditReservationModel.deleteMany({})
    ]);
    creditsService = new CreditsService({ creditRolloverEnabled: false });
  });

  async function createTestUser(email: string): Promise<string> {
    const user = await UserModel.create({
      name: "Audit User",
      email,
      emailNormalized: email.toLowerCase(),
      passwordHash: "hash",
      role: "user",
      status: "active",
      acceptedTermsAt: new Date()
    });
    return user._id.toString();
  }

  async function assertGrantAndWalletInvariants(userId: string): Promise<void> {
    const wallet = await CreditWalletModel.findOne({ userId }).lean();
    const grants = await CreditGrantModel.find({ userId }).lean();
    expect(wallet).toBeTruthy();

    let sumPlanRem = 0;
    let sumPromoRem = 0;
    let sumReserved = 0;

    for (const g of grants) {
      expect(g.remainingAmount).toBeGreaterThanOrEqual(0);
      expect(g.reservedAmount).toBeGreaterThanOrEqual(0);
      expect(g.consumedAmount).toBeGreaterThanOrEqual(0);
      expect(g.expiredAmount).toBeGreaterThanOrEqual(0);
      expect(g.initialAmount).toBe(
        g.remainingAmount + g.reservedAmount + g.consumedAmount + g.expiredAmount
      );
      if (g.status === "ACTIVE") {
        if (g.bucket === "plan") sumPlanRem += g.remainingAmount;
        if (g.bucket === "promo") sumPromoRem += g.remainingAmount;
      }
      sumReserved += g.reservedAmount;
    }

    expect(wallet!.planCredits).toBe(sumPlanRem);
    expect(wallet!.promoCredits).toBe(sumPromoRem);
    expect(wallet!.reservedCredits).toBe(sumReserved);
    expect(wallet!.availableCredits).toBe(wallet!.planCredits + wallet!.promoCredits);
  }

  it("supports legacy wallet (700 plan credits, 0 CreditGrants), preserves expiry, and backfills idempotently", async () => {
    const userId = await createTestUser("legacy@example.com");
    const legacyExpiry = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);

    await CreditWalletModel.create({
      userId,
      planCredits: 700,
      planCreditsExpiresAt: legacyExpiry,
      promoCredits: 50,
      availableCredits: 750,
      reservedCredits: 0,
      lifetimeEarned: 750,
      lifetimeConsumed: 0
    });

    // Ordinary read must NOT create arbitrary grants
    const readWallet = await creditsService.getWallet(userId);
    expect(readWallet.availableCredits).toBe(750);
    expect(await CreditGrantModel.countDocuments({ userId })).toBe(0);

    // Reserve 100 from legacy wallet -> succeeds and preserves planCreditsExpiresAt
    const res100 = await creditsService.reserveCredits(
      userId,
      100,
      { referenceType: "job", referenceId: "legacy-job-1" },
      "legacy-res-100"
    );
    expect(res100.wallet.planCredits).toBe(600);
    expect(res100.wallet.availableCredits).toBe(650);
    expect(res100.wallet.reservedCredits).toBe(100);
    expect(res100.wallet.planCreditsExpiresAt).toBe(legacyExpiry.toISOString());

    await creditsService.finalizeReservation(res100.reservation.id);

    // Run backfill migration twice -> idempotent, preserves remaining 600 + 50 and expiry
    const mig1 = await backfillLegacyCreditGrants();
    expect(mig1.planGrantsCreated).toBe(1);
    expect(mig1.promoGrantsCreated).toBe(1);
    expect(mig1.totalCreditsBackfilled).toBe(650);

    const mig2 = await backfillLegacyCreditGrants();
    expect(mig2.planGrantsCreated).toBe(0);
    expect(mig2.promoGrantsCreated).toBe(0);
    expect(mig2.totalCreditsBackfilled).toBe(0);

    await assertGrantAndWalletInvariants(userId);
    const backfilledPlanGrant = await CreditGrantModel.findOne({
      userId,
      bucket: "plan"
    }).lean();
    expect(backfilledPlanGrant?.expiresAt?.getTime()).toBe(legacyExpiry.getTime());
  });

  it("prevents overspending on concurrent reservations and maintains exact grant/wallet invariants", async () => {
    const userId = await createTestUser("concurrent@example.com");
    await creditsService.grantCredits(
      userId,
      100,
      {
        bucket: "plan",
        type: "PLAN_GRANT",
        referenceType: "payment",
        referenceId: "pay-conc",
        description: "Concurrent grant",
        expiresAt: new Date(Date.now() + 30 * 86_400_000)
      },
      "paid-plan-grant:pay-conc"
    );

    const [r1, r2] = await Promise.allSettled([
      creditsService.reserveCredits(
        userId,
        60,
        { referenceType: "job", referenceId: "conc-1" },
        "conc-res-1"
      ),
      creditsService.reserveCredits(
        userId,
        60,
        { referenceType: "job", referenceId: "conc-2" },
        "conc-res-2"
      )
    ]);

    const succeeded = [r1, r2].filter((r) => r.status === "fulfilled");
    const failed = [r1, r2].filter((r) => r.status === "rejected");
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);

    await assertGrantAndWalletInvariants(userId);
  });

  it("never reserves an expired grant during concurrent expiration/reservation and preserves reserved credits on expiry", async () => {
    const userId = await createTestUser("conc-exp@example.com");
    const grantExpiry = new Date(Date.now() + 60_000);
    await creditsService.grantCredits(
      userId,
      100,
      {
        bucket: "plan",
        type: "PLAN_GRANT",
        referenceType: "payment",
        referenceId: "pay-exp-1",
        description: "Expiring grant",
        expiresAt: grantExpiry
      },
      "paid-plan-grant:pay-exp-1"
    );

    // Reserve 40 while active, then grant expires -> only remaining 60 expire, 40 reserved stays finalizable
    const res40 = await creditsService.reserveCredits(
      userId,
      40,
      { referenceType: "job", referenceId: "pre-exp" },
      "pre-exp-40"
    );
    await CreditGrantModel.updateOne(
      { userId, idempotencyKey: "paid-plan-grant:pay-exp-1" },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );

    // Concurrent getWallet (triggers expiration) and reserveCredits(20) (must reject!)
    const [walletRes, reserveRes] = await Promise.allSettled([
      creditsService.getWallet(userId),
      creditsService.reserveCredits(
        userId,
        20,
        { referenceType: "job", referenceId: "after-exp" },
        "after-exp-20"
      )
    ]);
    expect(walletRes.status).toBe("fulfilled");
    expect(reserveRes.status).toBe("rejected");

    // Finalize the pre-expiry 40 reservation cleanly
    await creditsService.finalizeReservation(res40.reservation.id);
    await assertGrantAndWalletInvariants(userId);

    const grant = await CreditGrantModel.findOne({
      userId,
      idempotencyKey: "paid-plan-grant:pay-exp-1"
    }).lean();
    expect(grant?.consumedAmount).toBe(40);
    expect(grant?.expiredAmount).toBe(60);
    expect(grant?.remainingAmount).toBe(0);
    expect(grant?.reservedAmount).toBe(0);
  });

  it("handles dry-run, zero-credit wallets, null expiry, partial grant coverage, and concurrent/interrupted migrations safely", async () => {
    const uZero = await createTestUser("mig-zero@example.com");
    const uNullExp = await createTestUser("mig-nullexp@example.com");
    const uPartial = await createTestUser("mig-partial@example.com");

    // 1) Zero-credit wallet
    await CreditWalletModel.create({
      userId: uZero,
      planCredits: 0,
      planCreditsExpiresAt: null,
      promoCredits: 0,
      availableCredits: 0,
      reservedCredits: 0,
      lifetimeEarned: 0,
      lifetimeConsumed: 0
    });

    // 2) Legacy wallet with null planCreditsExpiresAt -> must NOT invent expiry
    await CreditWalletModel.create({
      userId: uNullExp,
      planCredits: 250,
      planCreditsExpiresAt: null,
      promoCredits: 40,
      availableCredits: 290,
      reservedCredits: 0,
      lifetimeEarned: 290,
      lifetimeConsumed: 0
    });

    // 3) Partially tracked wallet (300 already in CreditGrant, 400 untracked legacy)
    await creditsService.grantCredits(
      uPartial,
      300,
      {
        bucket: "plan",
        type: "PLAN_GRANT",
        referenceType: "payment",
        referenceId: "p-partial",
        description: "Tracked grant",
        expiresAt: new Date(Date.now() + 20 * 86_400_000)
      },
      "paid-plan-grant:p-partial"
    );
    await CreditWalletModel.updateOne(
      { userId: uPartial },
      { $inc: { planCredits: 400, availableCredits: 400, lifetimeEarned: 400 } }
    );

    const ledgerCountBefore = await CreditLedgerModel.countDocuments({});

    // Dry-run must create zero grants
    const dryRes = await backfillLegacyCreditGrants({ dryRun: true });
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.walletsInspected).toBe(3);
    expect(dryRes.walletsRequiringBackfill).toBe(2);
    expect(dryRes.walletsSkipped).toBe(1);
    expect(dryRes.missingPlanCredits).toBe(650);
    expect(dryRes.missingPromoCredits).toBe(40);
    expect(await CreditGrantModel.countDocuments({ referenceType: "migration" })).toBe(0);

    // Interrupted migration simulation -> retry succeeds cleanly
    vi.spyOn(CreditGrantModel, "create").mockRejectedValueOnce(new Error("Simulated migration crash"));
    await expect(backfillLegacyCreditGrants({ dryRun: false })).rejects.toThrow(/Simulated/);

    // Concurrent migration attempts -> both safe, no duplicate grants
    const [m1, m2] = await Promise.allSettled([
      backfillLegacyCreditGrants({ dryRun: false }),
      backfillLegacyCreditGrants({ dryRun: false })
    ]);
    expect(m1.status).toBe("fulfilled");
    expect(m2.status).toBe("fulfilled");

    // Verify invariants, null expiry preserved, zero ledger mutations
    expect(await CreditLedgerModel.countDocuments({})).toBe(ledgerCountBefore);
    const nullExpGrant = await CreditGrantModel.findOne({
      userId: uNullExp,
      bucket: "plan"
    }).lean();
    expect(nullExpGrant?.expiresAt).toBeNull();
    expect(nullExpGrant?.remainingAmount).toBe(250);

    await assertGrantAndWalletInvariants(uZero);
    await assertGrantAndWalletInvariants(uNullExp);
    await assertGrantAndWalletInvariants(uPartial);
  });
});
