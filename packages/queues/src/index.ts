import { Redis } from "ioredis";

export const QUEUE_NAMES = {
  humanizerJobs: "humanizer-jobs",
  emailJobs: "email-jobs",
  maintenanceJobs: "maintenance-jobs"
} as const;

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
