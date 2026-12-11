import { connectDatabase, disconnectDatabase, pingDatabase } from "@xzy/database";
import { RazorpayHttpClient } from "@xzy/integrations";
import {
  createEmailQueue,
  createHumanizationQueue,
  createMaintenanceQueue,
  createRedisConnection,
  enqueueEmailJob,
  enqueueHumanizationJob,
  enqueuePlanExpiryReminder,
  pingRedis
} from "@xzy/queues";
import { createApp } from "./app.js";
import { loadApiEnv } from "./config/env.js";
import { createRedisRateLimitStore } from "./middleware/rate-limit.js";

async function start(): Promise<void> {
  const env = loadApiEnv();
  const redis = createRedisConnection(env.REDIS_URL);

  await connectDatabase(env.MONGODB_URI);
  const redisOk = await pingRedis(redis);
  if (!redisOk) {
    throw new Error("Redis connection check failed during API startup");
  }

  const emailQueue = createEmailQueue(redis);
  const humanizationQueue = createHumanizationQueue(redis);
  const maintenanceQueue = createMaintenanceQueue(redis);

  const razorpay = new RazorpayHttpClient({
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET
  });

  if (!razorpay.isConfigured()) {
    console.warn("[api] Razorpay credentials not set; paid checkout is disabled.");
  }

  const app = createApp({
    environment: env.NODE_ENV,
    webBaseUrl: env.WEB_BASE_URL,
    allowedOrigins: env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim()),
    sessionTtlHours: env.SESSION_TTL_HOURS,
    cookieConfig: {
      domain: env.COOKIE_DOMAIN,
      secure: env.COOKIE_SECURE,
      sameSite: env.COOKIE_SAME_SITE
    },
    argon2: {
      memoryCost: env.ARGON2_MEMORY_COST,
      timeCost: env.ARGON2_TIME_COST,
      parallelism: env.ARGON2_PARALLELISM
    },
    mfaEncryptionKey: env.MFA_ENCRYPTION_KEY,
    creditRolloverEnabled: env.CREDIT_ROLLOVER_ENABLED,
    rateLimitStore: createRedisRateLimitStore(redis),
    enqueueEmail: async (payload) => {
      await enqueueEmailJob(emailQueue, payload);
    },
    enqueueHumanization: async (payload) => {
      await enqueueHumanizationJob(humanizationQueue, payload);
    },
    enqueuePlanExpiry: async (payload, delayMs) => {
      await enqueuePlanExpiryReminder(maintenanceQueue, payload, delayMs);
    },
    razorpay,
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
      await Promise.allSettled([
        emailQueue.close(),
        humanizationQueue.close(),
        disconnectDatabase(),
        redis.quit()
      ]);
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
