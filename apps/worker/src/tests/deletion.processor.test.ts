import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AuditLogModel,
  CreditGrantModel,
  CreditLedgerModel,
  CreditReservationModel,
  CreditWalletModel,
  CreditsService,
  DeletionRequestModel,
  DocumentModel,
  HumanizationJobModel,
  HumanizationResultModel,
  NotificationModel,
  PaymentModel,
  PlanModel,
  SessionModel,
  SupportMessageModel,
  SupportTicketModel,
  Types,
  UserModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import type { EmailJobPayload } from "@xzy/queues";
import {
  processAccountDeletionRequest,
  recoverPendingDeletionRequests
} from "../processors/deletion.processor.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ??
  "mongodb://127.0.0.1:27018/xzy_ai_phase9_worker_deletion_test?replicaSet=rs0";

describe("Worker DPDP Account Deletion Processor (Real MongoDB rs0)", () => {
  let creditsService: CreditsService;

  beforeAll(async () => {
    await connectDatabase(TEST_MONGO_URI);
    await DeletionRequestModel.syncIndexes();
  });

  afterAll(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PlanModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditGrantModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      CreditReservationModel.deleteMany({}),
      DocumentModel.deleteMany({}),
      HumanizationJobModel.deleteMany({}),
      HumanizationResultModel.deleteMany({}),
      NotificationModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      SupportTicketModel.deleteMany({}),
      SupportMessageModel.deleteMany({}),
      DeletionRequestModel.deleteMany({}),
      AuditLogModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    creditsService = new CreditsService({ creditRolloverEnabled: false });
    await Promise.all([
      UserModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PlanModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditGrantModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      CreditReservationModel.deleteMany({}),
      DocumentModel.deleteMany({}),
      HumanizationJobModel.deleteMany({}),
      HumanizationResultModel.deleteMany({}),
      NotificationModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      SupportTicketModel.deleteMany({}),
      SupportMessageModel.deleteMany({}),
      DeletionRequestModel.deleteMany({}),
      AuditLogModel.deleteMany({})
    ]);
  });

  it("hard-deletes personal content, refunds active reservations, anonymizes PII, preserves financial/audit records, and is idempotent", async () => {
    const user = await UserModel.create({
      name: "DPDP User",
      email: "dpdp.worker@example.com",
      emailNormalized: "dpdp.worker@example.com",
      passwordHash: "secret-hash",
      role: "user",
      status: "pending_deletion",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date()
    });

    await SessionModel.create({
      userId: user._id,
      tokenHash: "abc123hash",
      expiresAt: new Date(Date.now() + 3600_000)
    });

    await creditsService.grantCredits(
      user._id.toString(),
      100,
      {
        bucket: "plan",
        type: "PLAN_GRANT",
        referenceType: "plan",
        referenceId: "free",
        description: "Initial grant"
      },
      `grant-${user._id.toString()}`
    );
    const { reservation } = await creditsService.reserveCredits(
      user._id.toString(),
      5,
      {
        referenceType: "humanization",
        referenceId: "hum_pending_del"
      },
      `res-${user._id.toString()}`
    );

    await DocumentModel.create({
      userId: user._id,
      title: "Private Draft",
      originalText: "Sensitive text",
      humanizedText: "Sensitive rewritten",
      wordCount: 2,
      tone: "natural",
      style: "balanced",
      strength: "medium"
    });
    await NotificationModel.create({
      userId: user._id,
      type: "welcome",
      title: "Welcome",
      message: "Hello"
    });

    const job = await HumanizationJobModel.create({
      userId: user._id,
      jobId: "hum_pending_del",
      idempotencyKey: "hum-del-1",
      status: "QUEUED",
      inputText: "Highly personal essay",
      inputWordCount: 3,
      creditsRequired: 5,
      creditReservationId: new Types.ObjectId(reservation.id),
      settings: { tone: "natural", style: "balanced", strength: "medium" }
    });
    await HumanizationResultModel.create({
      jobId: job.jobId,
      humanizationJobId: job._id,
      userId: user._id,
      humanizedText: "Personal rewritten output",
      outputWordCount: 3,
      provider: "gemini",
      model: "gemini-2.5-flash",
      inputTokens: 10,
      outputTokens: 10,
      processingDurationMs: 100
    });

    const ticket = await SupportTicketModel.create({
      userId: user._id,
      ticketNumber: "TKT-DEL1",
      category: "payment",
      subject: "My private billing question",
      status: "open",
      priority: "normal",
      lastMessageAt: new Date()
    });
    await SupportMessageModel.create({
      ticketId: ticket._id,
      senderId: user._id,
      senderRole: "user",
      body: "My phone number is 555-1234",
      isInternalNote: false
    });

    const plan = await PlanModel.create({
      name: "Pro",
      slug: "pro",
      description: "Pro",
      priceInPaise: 99900,
      currency: "INR",
      billingInterval: "one_time_30d",
      durationDays: 30,
      credits: 1000,
      wordLimit: 2500
    });
    await PaymentModel.create({
      userId: user._id,
      planId: plan._id,
      internalOrderId: "int_del_1",
      razorpayOrderId: "order_del_1",
      razorpayPaymentId: "pay_del_1",
      amountInPaise: 99900,
      currency: "INR",
      status: "CAPTURED",
      fulfillmentStatus: "FULFILLED",
      planSnapshot: {
        slug: "pro",
        name: "Pro",
        priceInPaise: 99900,
        currency: "INR",
        credits: 1000,
        durationDays: 30
      },
      idempotencyKey: "pay-del-1"
    });

    const delReq = await DeletionRequestModel.create({
      userId: user._id,
      status: "requested",
      scheduledFor: new Date()
    });

    const emails: EmailJobPayload[] = [];
    const deps = {
      creditsService,
      enqueueEmail: async (payload: EmailJobPayload) => {
        emails.push(payload);
      }
    };

    const result = await processAccountDeletionRequest(deps, {
      deletionRequestId: delReq._id.toString(),
      userId: user._id.toString()
    });

    expect(result.status).toBe("completed");
    expect(result.summary).toMatchObject({
      documentsDeleted: 1,
      sessionsRevoked: 1,
      jobsScrubbed: 1,
      resultsDeleted: 1,
      notificationsDeleted: 1,
      supportMessagesRedacted: 1,
      reservationsRefunded: 1
    });

    // Personal content removed/scrubbed
    expect(await DocumentModel.countDocuments({ userId: user._id })).toBe(0);
    expect(await NotificationModel.countDocuments({ userId: user._id })).toBe(0);
    expect(await HumanizationResultModel.countDocuments({ userId: user._id })).toBe(0);
    const scrubbedJob = await HumanizationJobModel.findById(job._id);
    expect(scrubbedJob?.inputText).toBe("[DELETED]");
    expect(scrubbedJob?.status).toBe("CANCELLED");

    const redactedMsg = await SupportMessageModel.findOne({ ticketId: ticket._id });
    expect(redactedMsg?.body).toBe("[REDACTED_ON_ACCOUNT_DELETION]");

    // User PII anonymized
    const anonUser = await UserModel.findById(user._id).select("+passwordHash");
    expect(anonUser?.status).toBe("anonymized");
    expect(anonUser?.email).toBeNull();
    expect(anonUser?.emailNormalized).toBeNull();
    expect(anonUser?.name).toBe("Deleted User");

    // Financial & audit records preserved + reservation refunded cleanly
    expect(await PaymentModel.countDocuments({ userId: user._id })).toBe(1);
    expect(await CreditLedgerModel.countDocuments({ userId: user._id })).toBeGreaterThanOrEqual(3);
    const wallet = await CreditWalletModel.findOne({ userId: user._id });
    expect(wallet?.reservedCredits).toBe(0);
    expect(wallet?.planCredits).toBe(100);
    expect(await AuditLogModel.countDocuments({ action: "privacy.deletion.completed" })).toBe(1);

    // Confirmation email queued once
    expect(emails).toHaveLength(1);
    expect(emails[0]?.type).toBe("deletion_update");
    expect(emails[0]?.to).toBe("dpdp.worker@example.com");

    // Idempotent retry does not re-process or re-send email
    const retryRes = await processAccountDeletionRequest(deps, {
      deletionRequestId: delReq._id.toString(),
      userId: user._id.toString()
    });
    expect(retryRes.status).toBe("already_completed");
    expect(emails).toHaveLength(1);
  });

  it("recovers due requested deletion requests via sweeper", async () => {
    const user = await UserModel.create({
      name: "Sweeper User",
      email: "sweeper@example.com",
      emailNormalized: "sweeper@example.com",
      passwordHash: "hash",
      role: "user",
      status: "pending_deletion",
      acceptedTermsAt: new Date()
    });
    await DeletionRequestModel.create({
      userId: user._id,
      status: "requested",
      scheduledFor: new Date(Date.now() - 1000)
    });

    const processed = await recoverPendingDeletionRequests({
      creditsService,
      enqueueEmail: async () => {}
    });
    expect(processed).toBe(1);

    const updated = await UserModel.findById(user._id);
    expect(updated?.status).toBe("anonymized");
  });

  it("recovers stale processing requests after worker crash while not reclaiming active unexpired leases", async () => {
    const t0 = new Date("2026-12-12T10:00:00.000Z");
    const tActive = new Date("2026-12-12T10:02:00.000Z");
    const tExpired = new Date("2026-12-12T10:06:00.000Z");

    const user = await UserModel.create({
      name: "Stale Crash User",
      email: "stale.crash@example.com",
      emailNormalized: "stale.crash@example.com",
      passwordHash: "hash",
      role: "user",
      status: "pending_deletion",
      acceptedTermsAt: t0
    });

    // Simulate a worker that claimed the request and hard-crashed before completing
    const reqDoc = await DeletionRequestModel.create({
      userId: user._id,
      status: "processing",
      scheduledFor: t0,
      processingStartedAt: t0,
      leaseExpiresAt: new Date(t0.getTime() + 5 * 60 * 1000),
      processingOwner: "crashed-worker-1",
      attemptCount: 1
    });

    const emails: EmailJobPayload[] = [];

    // Active lease at t0+2m must NOT be reclaimed
    const activeSweep = await recoverPendingDeletionRequests({
      creditsService,
      enqueueEmail: async (p) => {
        emails.push(p);
      },
      now: () => tActive,
      workerId: "sweeper-active"
    });
    expect(activeSweep).toBe(0);
    expect((await DeletionRequestModel.findById(reqDoc._id))?.status).toBe("processing");

    // Expired lease at t0+6m IS reclaimed and completed
    const expiredSweep = await recoverPendingDeletionRequests({
      creditsService,
      enqueueEmail: async (p) => {
        emails.push(p);
      },
      now: () => tExpired,
      workerId: "sweeper-recovery"
    });
    expect(expiredSweep).toBe(1);
    expect(emails).toHaveLength(1);

    const done = await DeletionRequestModel.findById(reqDoc._id);
    expect(done?.status).toBe("completed");
    expect(done?.attemptCount).toBe(2);
    expect(done?.leaseExpiresAt).toBeNull();
    expect((await UserModel.findById(user._id))?.status).toBe("anonymized");

    // Repeated sweeps never reprocess or re-send confirmation email
    const repeatSweep = await recoverPendingDeletionRequests({
      creditsService,
      enqueueEmail: async (p) => {
        emails.push(p);
      },
      now: () => new Date(tExpired.getTime() + 60_000)
    });
    expect(repeatSweep).toBe(0);
    expect(emails).toHaveLength(1);
  });

  it("prevents concurrent sweepers from duplicating processing or confirmation emails", async () => {
    const user = await UserModel.create({
      name: "Concurrent User",
      email: "concurrent.del@example.com",
      emailNormalized: "concurrent.del@example.com",
      passwordHash: "hash",
      role: "user",
      status: "pending_deletion",
      acceptedTermsAt: new Date()
    });
    const reqDoc = await DeletionRequestModel.create({
      userId: user._id,
      status: "requested",
      scheduledFor: new Date(Date.now() - 1000)
    });

    const emails: EmailJobPayload[] = [];
    const results = await Promise.all([
      processAccountDeletionRequest(
        {
          creditsService,
          enqueueEmail: async (p) => {
            emails.push(p);
          },
          workerId: "worker-A"
        },
        { deletionRequestId: reqDoc._id.toString(), userId: user._id.toString() }
      ),
      processAccountDeletionRequest(
        {
          creditsService,
          enqueueEmail: async (p) => {
            emails.push(p);
          },
          workerId: "worker-B"
        },
        { deletionRequestId: reqDoc._id.toString(), userId: user._id.toString() }
      )
    ]);

    const completedCount = results.filter((r) => r.status === "completed").length;
    expect(completedCount).toBe(1);
    expect(emails).toHaveLength(1);
    expect(await AuditLogModel.countDocuments({ action: "privacy.deletion.completed" })).toBe(1);
  });

  it("recovers cleanly after a transient failure during deletion and resumes partial cleanup safely", async () => {
    const user = await UserModel.create({
      name: "Retry User",
      email: "retry.del@example.com",
      emailNormalized: "retry.del@example.com",
      passwordHash: "hash",
      role: "user",
      status: "pending_deletion",
      acceptedTermsAt: new Date()
    });

    await creditsService.grantCredits(
      user._id.toString(),
      50,
      {
        bucket: "plan",
        type: "PLAN_GRANT",
        referenceType: "plan",
        referenceId: "free",
        description: "Grant"
      },
      `grant-retry-${user._id.toString()}`
    );
    const { reservation } = await creditsService.reserveCredits(
      user._id.toString(),
      5,
      { referenceType: "humanization", referenceId: "hum_inflight" },
      `res-retry-${user._id.toString()}`
    );

    // Simulate in-flight PROCESSING job that must also be cancelled & scrubbed
    await HumanizationJobModel.create({
      userId: user._id,
      jobId: "hum_inflight",
      idempotencyKey: "hum-inflight-1",
      status: "PROCESSING",
      inputText: "In-flight private text",
      inputWordCount: 3,
      creditsRequired: 5,
      creditReservationId: new Types.ObjectId(reservation.id),
      settings: { tone: "natural", style: "balanced", strength: "medium" }
    });

    const reqDoc = await DeletionRequestModel.create({
      userId: user._id,
      status: "requested",
      scheduledFor: new Date(Date.now() - 1000)
    });

    // Inject transient failure in refundReservation on attempt 1
    let shouldFail = true;
    const flakyCredits = {
      refundReservation: async (
        resId: string,
        reason: string,
        session?: Parameters<CreditsService["refundReservation"]>[2]
      ) => {
        if (shouldFail) {
          shouldFail = false;
          throw new Error("Simulated transient DB failure");
        }
        return creditsService.refundReservation(resId, reason, session);
      }
    } as unknown as CreditsService;

    const emails: EmailJobPayload[] = [];

    await expect(
      processAccountDeletionRequest(
        {
          creditsService: flakyCredits,
          enqueueEmail: async (p) => {
            emails.push(p);
          },
          workerId: "worker-fail-1"
        },
        { deletionRequestId: reqDoc._id.toString(), userId: user._id.toString() }
      )
    ).rejects.toThrow(/Simulated transient DB failure/);

    // Lease was released immediately on caught failure; recovery sweeper retries cleanly
    const failedState = await DeletionRequestModel.findById(reqDoc._id);
    expect(failedState?.status).toBe("processing");
    expect(failedState?.lastError).toContain("Simulated transient DB failure");
    expect(emails).toHaveLength(0);

    const recovered = await recoverPendingDeletionRequests({
      creditsService: flakyCredits,
      enqueueEmail: async (p) => {
        emails.push(p);
      },
      workerId: "worker-retry-2"
    });
    expect(recovered).toBe(1);
    expect(emails).toHaveLength(1);

    const scrubbedJob = await HumanizationJobModel.findOne({ jobId: "hum_inflight" });
    expect(scrubbedJob?.status).toBe("CANCELLED");
    expect(scrubbedJob?.cancelRequested).toBe(true);
    expect(scrubbedJob?.inputText).toBe("[DELETED]");
    const wallet = await CreditWalletModel.findOne({ userId: user._id });
    expect(wallet?.reservedCredits).toBe(0);
    expect(wallet?.planCredits).toBe(50);
  });
});
