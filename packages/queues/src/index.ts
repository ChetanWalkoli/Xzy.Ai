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
  | "support_reply"
  | "deletion_update";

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

export interface AccountDeletionJobPayload {
  deletionRequestId: string;
  userId: string;
}

export type MaintenanceJobPayload = PlanExpiryReminderPayload | AccountDeletionJobPayload;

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

export const SENSITIVE_EMAIL_TYPES: ReadonlySet<EmailJobType> = new Set<EmailJobType>([
  "verification",
  "password_reset"
]);

export function sanitizeSensitiveText(text: string): string {
  return text
    .replace(/([?&](?:token|secret|code|key|password)=)[^&\s"'<>]+/gi, "$1[REDACTED]")
    .replace(/https?:\/\/[^\s"'<>]+(?:verify-email|reset-password)[^\s"'<>]*/gi, "[REDACTED_URL]");
}

export function sanitizeEmailJobPayload(payload: EmailJobPayload): EmailJobPayload {
  const scrubbed: EmailJobPayload = {
    type: payload.type,
    to: "[REDACTED]",
    recipientName: "[REDACTED]",
    idempotencyKey: payload.idempotencyKey
  };
  if (payload.subject) {
    scrubbed.subject = sanitizeSensitiveText(payload.subject);
  }
  return scrubbed;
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
      // SEC-01: Never retain completed email payloads (including actionUrls/tokens) in Redis.
      removeOnComplete: true,
      removeOnFail: {
        count: 100,
        age: 3600
      }
    }
  });
}

export async function enqueueEmailJob(
  queue: Queue<EmailJobPayload>,
  payload: EmailJobPayload
): Promise<string | undefined> {
  const isSensitive = SENSITIVE_EMAIL_TYPES.has(payload.type);
  const safeJobId = payload.idempotencyKey.replace(/:/g, "-");
  const job = await queue.add(payload.type, payload, {
    jobId: safeJobId,
    removeOnComplete: true,
    // SEC-01: Immediately purge permanently failed verification/password-reset jobs from Redis.
    ...(isSensitive ? { removeOnFail: true } : {})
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

export function createMaintenanceQueue(connection: Redis): Queue<MaintenanceJobPayload> {
  return new Queue<MaintenanceJobPayload>(QUEUE_NAMES.maintenanceJobs, {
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
  queue: Queue<MaintenanceJobPayload>,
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

export async function enqueueAccountDeletion(
  queue: Queue<MaintenanceJobPayload>,
  payload: AccountDeletionJobPayload
): Promise<string | undefined> {
  const job = await queue.add("account-deletion", payload, {
    jobId: `del-${payload.deletionRequestId}`
  });
  return job.id;
}
