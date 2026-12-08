import { connectDatabase, disconnectDatabase } from "@xzy/database";
import { QUEUE_NAMES, createRedisConnection, pingRedis } from "@xzy/queues";
import { loadWorkerEnv } from "./config/env.js";

async function startWorker(): Promise<void> {
  const env = loadWorkerEnv();
  const redis = createRedisConnection(env.REDIS_URL);

  await connectDatabase(env.MONGODB_URI);
  const redisReady = await pingRedis(redis);
  if (!redisReady) {
    throw new Error("Redis connection check failed during worker startup");
  }

  console.log(
    `[worker] connected (${env.NODE_ENV}); queues registered for Phase 2+: ${Object.values(QUEUE_NAMES).join(", ")}`
  );

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[worker] received ${signal}, shutting down...`);
    await Promise.allSettled([disconnectDatabase(), redis.quit()]);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

startWorker().catch((error) => {
  console.error("[worker] failed to start:", error);
  process.exit(1);
});
