import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, Queue } from "bullmq";
import { AIProviderError, type AIProvider } from "@xzy/ai";
import {
  CreditLedgerModel,
  CreditReservationModel,
  CreditWalletModel,
  CreditsService,
  HumanizationJobModel,
  HumanizationResultModel,
  OutboxEventModel,
  UserModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import type { HumanizationJobPayload } from "@xzy/queues";
import { createHumanizerJobProcessor } from "../processors/humanizer.processor.js";
import {
  recoverStaleHumanizationJobs,
  relayPendingOutboxEvents
} from "../processors/recovery.processor.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_phase4_worker_test?replicaSet=rs0";

describe("Worker Humanizer Processor & Recovery (Real MongoDB rs0)", () => {
  let creditsService: CreditsService;
  let userId: string;

  beforeAll(async () => {
    await connectDatabase(TEST_MONGO_URI);
  });

  afterAll(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      CreditReservationModel.deleteMany({}),
      HumanizationJobModel.deleteMany({}),
      HumanizationResultModel.deleteMany({}),
      OutboxEventModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      CreditReservationModel.deleteMany({}),
      HumanizationJobModel.deleteMany({}),
      HumanizationResultModel.deleteMany({}),
      OutboxEventModel.deleteMany({})
    ]);

    creditsService = new CreditsService({ creditRolloverEnabled: false });
    const user = await UserModel.create({
      name: "Worker Test User",
      email: "worker-test@example.com",
      emailNormalized: "worker-test@example.com",
      passwordHash: "hash",
      role: "user",
      status: "active",
      acceptedTermsAt: new Date()
    });
    userId = user._id.toString();

    await creditsService.grantCredits(
      userId,
      100,
      {
        bucket: "plan",
        type: "PLAN_GRANT",
        referenceType: "plan",
        referenceId: "free",
        description: "Test grant"
      },
      `grant-${userId}`
    );
  });

  async function seedJob(jobId: string, credits = 2) {
    const { reservation } = await creditsService.reserveCredits(
      userId,
      credits,
      { referenceType: "humanization", referenceId: jobId },
      `res-${jobId}`
    );
    return HumanizationJobModel.create({
      userId,
      jobId,
      idempotencyKey: `idem-${jobId}`,
      status: "QUEUED",
      inputText: "Original text for processing.",
      inputWordCount: credits * 100 - 10,
      creditsRequired: credits,
      creditReservationId: reservation.id,
      settings: { tone: "natural", style: "balanced", strength: "medium" },
      progress: 10
    });
  }

  it("processes job successfully, finalizes credits, and ignores duplicate delivery", async () => {
    await seedJob("hum_ok_1", 2);

    const provider: AIProvider = {
      getProviderName: () => "gemini",
      getModelName: () => "gemini-2.5-flash",
      humanize: vi.fn().mockResolvedValue({
        text: "Rewritten natural prose.",
        provider: "gemini",
        model: "gemini-2.5-flash",
        inputTokens: 20,
        outputTokens: 10,
        durationMs: 120
      })
    };

    const processor = createHumanizerJobProcessor({
      aiProvider: provider,
      creditsService,
      maxRetries: 2,
      timeoutMs: 5000
    });

    const bullJob = { data: { jobId: "hum_ok_1", userId } } as Job<HumanizationJobPayload>;
    const r1 = await processor(bullJob);
    expect(r1.status).toBe("COMPLETED");

    // Duplicate delivery is a no-op and does not re-call Gemini or double-charge
    const r2 = await processor(bullJob);
    expect(r2.status).toBe("COMPLETED");
    expect(provider.humanize).toHaveBeenCalledTimes(1);

    const wallet = await creditsService.getWallet(userId);
    expect(wallet.availableCredits).toBe(98);
    expect(wallet.reservedCredits).toBe(0);
    expect(wallet.lifetimeConsumed).toBe(2);

    const result = await HumanizationResultModel.findOne({ jobId: "hum_ok_1" });
    expect(result?.humanizedText).toBe("Rewritten natural prose.");
  });

  it("retries transient errors and refunds exactly once when retries exhaust or error is permanent", async () => {
    await seedJob("hum_retry_1", 3);

    const flakyProvider: AIProvider = {
      getProviderName: () => "gemini",
      getModelName: () => "gemini-2.5-flash",
      humanize: vi
        .fn()
        .mockRejectedValue(new AIProviderError("AI_TIMEOUT", "Timed out", true))
    };

    const processor = createHumanizerJobProcessor({
      aiProvider: flakyProvider,
      creditsService,
      maxRetries: 1,
      timeoutMs: 5000
    });

    const bullJob = { data: { jobId: "hum_retry_1", userId } } as Job<HumanizationJobPayload>;

    // Attempt 1 throws for BullMQ retry; credits remain reserved
    await expect(processor(bullJob)).rejects.toThrow("Timed out");
    let wallet = await creditsService.getWallet(userId);
    expect(wallet.reservedCredits).toBe(3);

    // Attempt 2 exhausts maxRetries=1 -> marks FAILED & refunds
    const finalRes = await processor(bullJob);
    expect(finalRes.status).toBe("FAILED");
    wallet = await creditsService.getWallet(userId);
    expect(wallet.availableCredits).toBe(100);
    expect(wallet.reservedCredits).toBe(0);

    // Non-retryable error fails & refunds immediately on first attempt
    await seedJob("hum_perm_1", 4);
    const permProvider: AIProvider = {
      getProviderName: () => "gemini",
      getModelName: () => "gemini-2.5-flash",
      humanize: vi
        .fn()
        .mockRejectedValue(new AIProviderError("AI_QUOTA_EXCEEDED", "Quota exceeded", false))
    };
    const permProcessor = createHumanizerJobProcessor({
      aiProvider: permProvider,
      creditsService,
      maxRetries: 2,
      timeoutMs: 5000
    });

    const permOut = await permProcessor({
      data: { jobId: "hum_perm_1", userId }
    } as Job<HumanizationJobPayload>);
    expect(permOut.status).toBe("FAILED");
    wallet = await creditsService.getWallet(userId);
    expect(wallet.availableCredits).toBe(100);
  });

  it("recovers crashed jobs with existing result, relays outbox events, and expires stale jobs", async () => {
    // 1. Crash recovery when result was saved before worker died
    const jobDoc = await seedJob("hum_crash_1", 2);
    await HumanizationJobModel.updateOne(
      { _id: jobDoc._id },
      { $set: { status: "PROCESSING" } }
    );
    await HumanizationResultModel.create({
      jobId: "hum_crash_1",
      humanizationJobId: jobDoc._id,
      userId,
      humanizedText: "Already generated before crash.",
      outputWordCount: 4,
      provider: "gemini",
      model: "gemini-2.5-flash",
      processingDurationMs: 90
    });

    const neverCalledProvider: AIProvider = {
      getProviderName: () => "gemini",
      getModelName: () => "gemini-2.5-flash",
      humanize: vi.fn()
    };
    const processor = createHumanizerJobProcessor({
      aiProvider: neverCalledProvider,
      creditsService,
      maxRetries: 2,
      timeoutMs: 5000
    });
    const rec = await processor({
      data: { jobId: "hum_crash_1", userId }
    } as Job<HumanizationJobPayload>);
    expect(rec.status).toBe("COMPLETED");
    expect(neverCalledProvider.humanize).not.toHaveBeenCalled();

    // 2. Outbox relay test
    const pendingJob = await seedJob("hum_outbox_1", 1);
    await HumanizationJobModel.updateOne({ _id: pendingJob._id }, { $set: { status: "PENDING" } });
    await OutboxEventModel.create({
      eventType: "humanization.queued",
      aggregateId: "hum_outbox_1",
      payload: { jobId: "hum_outbox_1", userId },
      status: "PENDING",
      nextAttemptAt: new Date(Date.now() - 1000)
    });

    const add = vi.fn().mockResolvedValue({ id: "hum_outbox_1" });
    const relayed = await relayPendingOutboxEvents({ add } as unknown as Queue<HumanizationJobPayload>);
    expect(relayed).toBe(1);
    const updatedOutbox = await OutboxEventModel.findOne({ aggregateId: "hum_outbox_1" });
    expect(updatedOutbox?.status).toBe("PUBLISHED");

    // 3. Stale job recovery refunds credits
    await HumanizationJobModel.updateOne(
      { _id: pendingJob._id },
      { $set: { updatedAt: new Date(Date.now() - 600_000) } },
      { timestamps: false }
    );
    const staleCount = await recoverStaleHumanizationJobs(creditsService, 60_000);
    expect(staleCount).toBe(1);
    const finalJob = await HumanizationJobModel.findById(pendingJob._id);
    expect(finalJob?.status).toBe("FAILED");
    expect(finalJob?.errorCode).toBe("JOB_EXPIRED");
  });

  it("never persists humanized output or restores text when a job is scrubbed/cancelled by account deletion mid-flight or on retry", async () => {
    const job = await seedJob("hum_del_race_1", 1);

    // 1. Mid-flight deletion scrubs inputText & marks job CANCELLED while AI call is running
    const midFlightProvider: AIProvider = {
      getProviderName: () => "gemini",
      getModelName: () => "gemini-2.5-flash",
      humanize: vi.fn(async () => {
        await HumanizationJobModel.updateOne(
          { _id: job._id },
          {
            $set: {
              status: "CANCELLED",
              cancelRequested: true,
              inputText: "[DELETED]",
              cancelledAt: new Date()
            }
          }
        );
        return {
          text: "Should never be persisted after deletion",
          provider: "gemini",
          model: "gemini-2.5-flash",
          inputTokens: 10,
          outputTokens: 10,
          durationMs: 25
        };
      })
    };

    const processor = createHumanizerJobProcessor({
      aiProvider: midFlightProvider,
      creditsService,
      maxRetries: 2,
      timeoutMs: 5000
    });

    const res1 = await processor({
      data: { jobId: "hum_del_race_1", userId }
    } as Job<HumanizationJobPayload>);
    expect(res1.status).toBe("CANCELLED");
    expect(await HumanizationResultModel.countDocuments({ jobId: "hum_del_race_1" })).toBe(0);
    const afterJob = await HumanizationJobModel.findById(job._id);
    expect(afterJob?.inputText).toBe("[DELETED]");

    // 2. Subsequent retry on a scrubbed job skips AI call and restores nothing
    const retryRes = await processor({
      data: { jobId: "hum_del_race_1", userId }
    } as Job<HumanizationJobPayload>);
    expect(retryRes.status).toBe("CANCELLED");
    expect(midFlightProvider.humanize).toHaveBeenCalledTimes(1);
    expect(await HumanizationResultModel.countDocuments({ jobId: "hum_del_race_1" })).toBe(0);
  });
});
