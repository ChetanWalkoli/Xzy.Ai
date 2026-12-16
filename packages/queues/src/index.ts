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

export type RedisDeploymentMode = "managed_tls" | "private_docker";

export interface RedisUrlSummary {
  protocol: string;
  hostname: string;
  isLocalhost: boolean;
  isTls: boolean;
  hasAuth: boolean;
}

const LOCAL_REDIS_HOST_REGEX = /^(?:localhost|127\.0\.0\.1|::1|0\.0\.0\.0|.+\.localhost)$/i;
const SINGLE_LABEL_DOCKER_HOST_REGEX = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

function isRfc1918PrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4) {
    return false;
  }
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    return false;
  }
  const [a, b] = octets as [number, number, number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function isPrivateDockerRedisHost(hostname: string): boolean {
  if (LOCAL_REDIS_HOST_REGEX.test(hostname)) {
    return false;
  }
  return (
    (!hostname.includes(".") && SINGLE_LABEL_DOCKER_HOST_REGEX.test(hostname)) ||
    isRfc1918PrivateIpv4(hostname)
  );
}

export function redactRedisUrl(text: string): string {
  return text.replace(/rediss?:\/\/[^\s"'`]+/gi, "rediss://<REDACTED>");
}

export function parseRedisUrlSummary(redisUrl: string): RedisUrlSummary {
  const trimmed = redisUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("REDIS_URL is not a valid Redis connection URL.");
  }

  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    throw new Error('REDIS_URL must use the "redis://" or "rediss://" protocol.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLocalhost = LOCAL_REDIS_HOST_REGEX.test(hostname);
  const isTls = parsed.protocol === "rediss:";
  const hasAuth = Boolean(parsed.password && parsed.password.trim().length > 0);

  return {
    protocol: parsed.protocol,
    hostname,
    isLocalhost,
    isTls,
    hasAuth
  };
}

export function assertSafeRedisUrlForEnvironment(
  redisUrl: string,
  nodeEnv: "development" | "test" | "staging" | "production",
  deploymentMode: RedisDeploymentMode = "managed_tls"
): RedisUrlSummary {
  const summary = parseRedisUrlSummary(redisUrl);

  if (nodeEnv === "production" || nodeEnv === "staging") {
    if (summary.isLocalhost) {
      throw new Error(`REDIS_URL must not point to localhost/loopback in ${nodeEnv}.`);
    }
    if (deploymentMode === "private_docker") {
      if (!isPrivateDockerRedisHost(summary.hostname)) {
        throw new Error(
          `REDIS_URL host must be a private Docker service name or RFC1918 IP when REDIS_DEPLOYMENT_MODE="private_docker" in ${nodeEnv}.`
        );
      }
    } else if (!summary.isTls) {
      throw new Error(`REDIS_URL must use TLS ("rediss://") in ${nodeEnv}.`);
    }
    if (!summary.hasAuth) {
      throw new Error(`REDIS_URL must include authentication credentials (password) in ${nodeEnv}.`);
    }
    return summary;
  }

  if (nodeEnv === "test" && !summary.isLocalhost) {
    throw new Error(
      'REDIS_URL must point to a local isolated Redis instance when NODE_ENV is "test".'
    );
  }

  return summary;
}

export function createRedisConnection(redisUrl: string): Redis {
  const summary = parseRedisUrlSummary(redisUrl);
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
    connectTimeout: 10_000,
    keepAlive: 30_000,
    retryStrategy: (times: number) => Math.min(times * 250, 5_000),
    ...(summary.isTls ? { tls: { servername: summary.hostname } } : {})
  });

  client.on("error", (err: unknown) => {
    const msg = err instanceof Error ? redactRedisUrl(err.message) : "Unknown Redis error";
    console.error(`[queues:redis] connection error: ${msg}`);
  });

  client.on("reconnecting", (delayMs: number) => {
    console.warn(`[queues:redis] reconnecting in ${delayMs}ms...`);
  });

  return client;
}

export async function checkRedisEvictionPolicy(redis: Redis): Promise<string | null> {
  try {
    if (redis.status === "wait") {
      await redis.connect();
    }
    const result = (await redis.config("GET", "maxmemory-policy")) as unknown;
    if (Array.isArray(result) && result.length >= 2 && typeof result[1] === "string") {
      return result[1];
    }
    return null;
  } catch {
    // Managed Redis providers (e.g. Upstash/ElastiCache) may restrict CONFIG GET; treat as unverifiable rather than fatal.
    return null;
  }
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
