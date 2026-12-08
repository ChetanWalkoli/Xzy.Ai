import { connectDatabase, disconnectDatabase, pingDatabase } from "@xzy/database";
import { createRedisConnection, pingRedis } from "@xzy/queues";
import { createApp } from "./app.js";
import { loadApiEnv } from "./config/env.js";

async function start(): Promise<void> {
  const env = loadApiEnv();
  const redis = createRedisConnection(env.REDIS_URL);

  await connectDatabase(env.MONGODB_URI);
  await pingRedis(redis);

  const app = createApp({
    environment: env.NODE_ENV,
    allowedOrigins: env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim()),
    healthDeps: {
      checkDb: pingDatabase,
      checkRedis: () => pingRedis(redis)
    }
  });

  const server = app.listen(env.API_PORT, () => {
    console.log(`[api] listening on port ${env.API_PORT} (${env.NODE_ENV})`);
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[api] received ${signal}, shutting down...`);
    server.close(async () => {
      await Promise.allSettled([disconnectDatabase(), redis.quit()]);
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

start().catch((error) => {
  console.error("[api] failed to start:", error);
  process.exit(1);
});
