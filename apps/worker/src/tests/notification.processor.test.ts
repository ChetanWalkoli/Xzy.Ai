import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Job } from "bullmq";
import {
  NotificationDedupeModel,
  NotificationModel,
  PlanModel,
  UserModel,
  UserPlanModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import type { EmailJobPayload, PlanExpiryReminderPayload } from "@xzy/queues";
import {
  createPlanExpiryReminderProcessor,
  emitWorkerNotification
} from "../processors/notification.processor.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ??
  "mongodb://127.0.0.1:27018/xzy_ai_phase8_worker_test?replicaSet=rs0";

describe("Worker Notifications & Plan Expiry Reminder (Real MongoDB rs0)", () => {
  beforeAll(async () => {
    await connectDatabase(TEST_MONGO_URI);
    await Promise.all([NotificationModel.syncIndexes(), NotificationDedupeModel.syncIndexes()]);
  });

  afterAll(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      NotificationModel.deleteMany({}),
      NotificationDedupeModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      NotificationModel.deleteMany({}),
      NotificationDedupeModel.deleteMany({})
    ]);
  });

  it("delivers plan_expiring once for active matching plan and skips superseded or changed plans", async () => {
    const user = await UserModel.create({
      name: "Expiry User",
      email: "expiry@example.com",
      emailNormalized: "expiry@example.com",
      passwordHash: "hash",
      role: "user",
      status: "active",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date()
    });
    const plan = await PlanModel.create({
      name: "Pro",
      slug: "pro",
      description: "Pro pass",
      priceInPaise: 99900,
      currency: "INR",
      billingInterval: "one_time_30d",
      durationDays: 30,
      credits: 1000,
      wordLimit: 2500
    });
    const expiresAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const activePlan = await UserPlanModel.create({
      userId: user._id,
      planId: plan._id,
      planSlug: plan.slug,
      planName: plan.name,
      status: "active",
      startsAt: new Date(),
      expiresAt,
      activatedAt: new Date(),
      source: "payment"
    });

    const emails: EmailJobPayload[] = [];
    const processor = createPlanExpiryReminderProcessor(async (payload) => {
      emails.push(payload);
    });

    const job = {
      data: {
        userId: user._id.toString(),
        userPlanId: activePlan._id.toString(),
        expectedExpiresAtIso: expiresAt.toISOString()
      }
    } as Job<PlanExpiryReminderPayload>;

    // First delivery succeeds
    const first = await processor(job);
    expect(first.delivered).toBe(true);
    expect(emails).toHaveLength(1);
    expect(await NotificationModel.countDocuments({ userId: user._id })).toBe(1);

    // Duplicate job delivery is deduplicated
    const dup = await processor(job);
    expect(dup.delivered).toBe(false);
    expect(emails).toHaveLength(1);

    // Superseded plan is skipped
    const supersededPlan = await UserPlanModel.create({
      userId: user._id,
      planId: plan._id,
      planSlug: plan.slug,
      planName: plan.name,
      status: "superseded",
      startsAt: new Date(),
      expiresAt,
      activatedAt: new Date(),
      source: "payment"
    });
    const supRes = await processor({
      data: {
        userId: user._id.toString(),
        userPlanId: supersededPlan._id.toString(),
        expectedExpiresAtIso: expiresAt.toISOString()
      }
    } as Job<PlanExpiryReminderPayload>);
    expect(supRes).toEqual({ delivered: false, reason: "plan_inactive_or_missing" });
  });

  it("deduplicates same-day low_credits alerts and respects user preferences", async () => {
    const user = await UserModel.create({
      name: "Low Credit User",
      email: "lowcr@example.com",
      emailNormalized: "lowcr@example.com",
      passwordHash: "hash",
      role: "user",
      status: "active",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date(),
      notificationPreferences: { emailProduct: false, emailBilling: true, inAppAll: true }
    });

    const emails: EmailJobPayload[] = [];
    const enqueue = async (p: EmailJobPayload) => {
      emails.push(p);
    };

    const utcDay = new Date().toISOString().slice(0, 10);
    const params = {
      userId: user._id.toString(),
      type: "low_credits" as const,
      title: "Low credit balance",
      message: "You have 5 credits remaining.",
      actionUrl: "/credits",
      dedupeKey: `low-cr:${user._id.toString()}:${utcDay}`,
      emailSubject: "Low credits",
      emailSummary: "Low credits",
      preferenceCategory: "product" as const
    };

    expect(await emitWorkerNotification(params, enqueue)).toBe(true);
    // Email was opted out via emailProduct: false
    expect(emails).toHaveLength(0);
    // Second call on same UTC day is deduplicated
    expect(await emitWorkerNotification(params, enqueue)).toBe(false);
    expect(await NotificationModel.countDocuments({ userId: user._id })).toBe(1);
  });

  it("deduplicates same-day low_credits emails persistently when inAppAll=false (independent of BullMQ job retention)", async () => {
    const user = await UserModel.create({
      name: "Email Only User",
      email: "emailonly@example.com",
      emailNormalized: "emailonly@example.com",
      passwordHash: "hash",
      role: "user",
      status: "active",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date(),
      notificationPreferences: { emailProduct: true, emailBilling: true, inAppAll: false }
    });

    const dispatchedEmails: EmailJobPayload[] = [];
    // Simulate BullMQ removeOnComplete: true (no in-memory/Redis jobId cache kept)
    const enqueue = async (p: EmailJobPayload) => {
      dispatchedEmails.push(p);
    };

    const day1Params = {
      userId: user._id.toString(),
      type: "low_credits" as const,
      title: "Low credit balance",
      message: "You have 4 credits remaining.",
      actionUrl: "/credits",
      dedupeKey: `low-cr:${user._id.toString()}:2026-12-12`,
      emailSubject: "Low credits",
      emailSummary: "Low credits",
      preferenceCategory: "product" as const
    };

    // First call sends email and does NOT create in-app notification
    expect(await emitWorkerNotification(day1Params, enqueue)).toBe(true);
    expect(dispatchedEmails).toHaveLength(1);
    expect(await NotificationModel.countDocuments({ userId: user._id })).toBe(0);

    // Repeated call on same UTC day (after BullMQ removed completed job) sends 0 duplicates
    expect(await emitWorkerNotification(day1Params, enqueue)).toBe(false);
    expect(dispatchedEmails).toHaveLength(1);
    expect(await NotificationModel.countDocuments({ userId: user._id })).toBe(0);

    // Next UTC day delivers fresh email
    const day2Params = {
      ...day1Params,
      dedupeKey: `low-cr:${user._id.toString()}:2026-12-13`
    };
    expect(await emitWorkerNotification(day2Params, enqueue)).toBe(true);
    expect(dispatchedEmails).toHaveLength(2);
    expect(await NotificationModel.countDocuments({ userId: user._id })).toBe(0);
  });

  it("handles concurrent workers, both channels disabled, transient email retries, crash after claim, and preference changes", async () => {
    // 1. Both channels disabled -> emits nothing and does not burn dedupe slot
    const optOutUser = await UserModel.create({
      name: "OptOut User",
      email: "optout@example.com",
      emailNormalized: "optout@example.com",
      passwordHash: "hash",
      role: "user",
      status: "active",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date(),
      notificationPreferences: { emailProduct: false, emailBilling: false, inAppAll: false }
    });

    const emails: EmailJobPayload[] = [];
    const baseParams = {
      userId: optOutUser._id.toString(),
      type: "low_credits" as const,
      title: "Low credit balance",
      message: "Low balance",
      actionUrl: "/credits",
      dedupeKey: `low-cr:${optOutUser._id.toString()}:2026-12-12`,
      emailSubject: "Low credits",
      emailSummary: "Low credits",
      preferenceCategory: "product" as const
    };

    expect(
      await emitWorkerNotification(baseParams, async (p) => {
        emails.push(p);
      })
    ).toBe(false);
    expect(emails).toHaveLength(0);
    expect(await NotificationDedupeModel.countDocuments({ userId: optOutUser._id })).toBe(0);

    // 2. User enables emailProduct while still below threshold -> receives 1 email on same UTC day
    await UserModel.updateOne(
      { _id: optOutUser._id },
      { $set: { "notificationPreferences.emailProduct": true } }
    );
    expect(
      await emitWorkerNotification(baseParams, async (p) => {
        emails.push(p);
      })
    ).toBe(true);
    expect(emails).toHaveLength(1);

    // 3. Concurrent workers racing on identical low_credits event -> exactly 1 email & 1 in-app
    const raceUser = await UserModel.create({
      name: "Race User",
      email: "race.lowcr@example.com",
      emailNormalized: "race.lowcr@example.com",
      passwordHash: "hash",
      role: "user",
      status: "active",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date(),
      notificationPreferences: { emailProduct: true, emailBilling: true, inAppAll: true }
    });
    const raceEmails: EmailJobPayload[] = [];
    const raceParams = {
      ...baseParams,
      userId: raceUser._id.toString(),
      dedupeKey: `low-cr:${raceUser._id.toString()}:2026-12-12`
    };
    await Promise.all([
      emitWorkerNotification(raceParams, async (p) => {
        raceEmails.push(p);
      }),
      emitWorkerNotification(raceParams, async (p) => {
        raceEmails.push(p);
      }),
      emitWorkerNotification(raceParams, async (p) => {
        raceEmails.push(p);
      })
    ]);
    expect(raceEmails).toHaveLength(1);
    expect(await NotificationModel.countDocuments({ userId: raceUser._id })).toBe(1);

    // 4. Transient email enqueue failure releases claim so retry succeeds without marking failed dispatch as sent
    const retryUser = await UserModel.create({
      name: "Retry LowCr User",
      email: "retry.lowcr@example.com",
      emailNormalized: "retry.lowcr@example.com",
      passwordHash: "hash",
      role: "user",
      status: "active",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date(),
      notificationPreferences: { emailProduct: true, emailBilling: true, inAppAll: false }
    });
    const retryParams = {
      ...baseParams,
      userId: retryUser._id.toString(),
      dedupeKey: `low-cr:${retryUser._id.toString()}:2026-12-12`
    };
    let failOnce = true;
    const retryEmails: EmailJobPayload[] = [];
    await expect(
      emitWorkerNotification(retryParams, async (p) => {
        if (failOnce) {
          failOnce = false;
          throw new Error("Transient Redis error");
        }
        retryEmails.push(p);
      })
    ).rejects.toThrow(/Transient Redis error/);
    expect(retryEmails).toHaveLength(0);
    expect(await NotificationDedupeModel.countDocuments({ userId: retryUser._id })).toBe(0);

    // Retry succeeds and subsequent duplicate is blocked
    expect(
      await emitWorkerNotification(retryParams, async (p) => {
        retryEmails.push(p);
      })
    ).toBe(true);
    expect(retryEmails).toHaveLength(1);
    expect(
      await emitWorkerNotification(retryParams, async (p) => {
        retryEmails.push(p);
      })
    ).toBe(false);
    expect(retryEmails).toHaveLength(1);

    // 5. Worker crash after claiming (stale pending lease) is reclaimed after lease expires
    const crashUser = await UserModel.create({
      name: "Crash Claim User",
      email: "crash.claim@example.com",
      emailNormalized: "crash.claim@example.com",
      passwordHash: "hash",
      role: "user",
      status: "active",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date(),
      notificationPreferences: { emailProduct: true, emailBilling: true, inAppAll: false }
    });
    const t0 = new Date("2026-12-12T12:00:00.000Z");
    const crashKey = `low-cr:${crashUser._id.toString()}:2026-12-12`;
    await NotificationDedupeModel.create({
      userId: crashUser._id,
      type: "low_credits",
      channel: "email",
      dedupeKey: crashKey,
      status: "pending",
      claimToken: "crashed-worker-token",
      claimExpiresAt: new Date(t0.getTime() + 60_000),
      dispatchedAt: null,
      expiresAt: new Date(t0.getTime() + 86_400_000),
      createdAt: t0
    });

    const crashEmails: EmailJobPayload[] = [];
    const crashParams = { ...baseParams, userId: crashUser._id.toString(), dedupeKey: crashKey };

    // Before lease expires: not reclaimed
    expect(
      await emitWorkerNotification(
        crashParams,
        async (p) => {
          crashEmails.push(p);
        },
        { now: () => new Date(t0.getTime() + 30_000) }
      )
    ).toBe(false);
    expect(crashEmails).toHaveLength(0);

    // After lease expires: reclaimed and dispatched once
    expect(
      await emitWorkerNotification(
        crashParams,
        async (p) => {
          crashEmails.push(p);
        },
        { now: () => new Date(t0.getTime() + 120_000) }
      )
    ).toBe(true);
    expect(crashEmails).toHaveLength(1);
  });
});
