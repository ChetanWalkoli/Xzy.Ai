import { Queue } from "bullmq";
import { Redis } from "ioredis";

export const QUEUE_NAMES = {
  humanizerJobs: "humanizer-jobs",
  emailJobs: "email-jobs",
  maintenanceJobs: "maintenance-jobs"
} as const;

export type EmailJobType =
  | "verification"
  | "password_reset"
  | "security_alert"
  | "payment_success"
  | "payment_failed"
  | "low_credits"
  | "plan_expiring"
  | "job_failed"
  | "support_reply";

export interface EmailJobPayload {
  type: EmailJobType;
  to: string;
  recipientName: string;
  subject?: string;
  actionUrl?: string;
  eventSummary?: string;
  idempotencyKey: string;
}

export interface PlanExpiryReminderPayload {
  userId: string;
  userPlanId: string;
  expectedExpiresAtIso: string;
}

export interface HumanizationJobPayload {
  jobId: string;
  userId: string;
}

export function createRedisConnection(redisUrl: string): Redis {
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true
  });
}

export async function pingRedis(redis: Redis): Promise<boolean> {
  try {
    if (redis.status === "wait") {
      await redis.connect();
    }
    const pong = await redis.ping();
    return pong === "PONG";
  } catch {
    return false;
  }
}

export function createEmailQueue(connection: Redis): Queue<EmailJobPayload> {
  return new Queue<EmailJobPayload>(QUEUE_NAMES.emailJobs, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: {
        type: "exponential",
        delay: 5000
      },
      removeOnComplete: 500,
      removeOnFail: 1000
    }
  });
}

export async function enqueueEmailJob(
  queue: Queue<EmailJobPayload>,
  payload: EmailJobPayload
): Promise<string | undefined> {
  const job = await queue.add(payload.type, payload, {
    jobId: payload.idempotencyKey
  });
  return job.id;
}

export function createHumanizationQueue(
  connection: Redis,
  maxRetries = 2
): Queue<HumanizationJobPayload> {
  return new Queue<HumanizationJobPayload>(QUEUE_NAMES.humanizerJobs, {
    connection,
    defaultJobOptions: {
      attempts: maxRetries + 1,
      backoff: {
        type: "exponential",
        delay: 3000
      },
      removeOnComplete: 1000,
      removeOnFail: 2000
    }
  });
}

export async function enqueueHumanizationJob(
  queue: Queue<HumanizationJobPayload>,
  payload: HumanizationJobPayload
): Promise<string | undefined> {
  const job = await queue.add("humanize", payload, {
    jobId: payload.jobId
  });
  return job.id;
}

export function createMaintenanceQueue(connection: Redis): Queue<PlanExpiryReminderPayload> {
  return new Queue<PlanExpiryReminderPayload>(QUEUE_NAMES.maintenanceJobs, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: {
        type: "exponential",
        delay: 5000
      },
      removeOnComplete: 500,
      removeOnFail: 1000
    }
  });
}

export async function enqueuePlanExpiryReminder(
  queue: Queue<PlanExpiryReminderPayload>,
  payload: PlanExpiryReminderPayload,
  delayMs: number
): Promise<string | undefined> {
  const safeDelay = Math.max(0, Math.floor(delayMs));
  const job = await queue.add("plan-expiry-reminder", payload, {
    jobId: `plan-exp-${payload.userPlanId}`,
    delay: safeDelay
  });
  return job.id;
}
