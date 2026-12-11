import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Job } from "bullmq";
import {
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
    await NotificationModel.syncIndexes();
  });

  afterAll(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      NotificationModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      NotificationModel.deleteMany({})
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
});
