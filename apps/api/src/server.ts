import { connectDatabase, disconnectDatabase, pingDatabase } from "@xzy/database";
import { RazorpayHttpClient } from "@xzy/integrations";
import {
  checkRedisEvictionPolicy,
  createEmailQueue,
  createHumanizationQueue,
  createMaintenanceQueue,
  createRedisConnection,
  enqueueAccountDeletion,
  enqueueEmailJob,
  enqueueHumanizationJob,
  enqueuePlanExpiryReminder,
  pingRedis
} from "@xzy/queues";
import { createApp } from "./app.js";
import { loadApiEnv } from "./config/env.js";
import { createRedisRateLimitStore } from "./middleware/rate-limit.js";
import { flushApiSentry, initApiSentry } from "./utils/sentry.js";

async function start(): Promise<void> {
  const env = loadApiEnv();
  initApiSentry({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    release: env.SENTRY_RELEASE,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE
  });
  const redis = createRedisConnection(env.REDIS_URL);

  const isProdLike = env.NODE_ENV === "production" || env.NODE_ENV === "staging";
  await connectDatabase(env.MONGODB_URI, {
    maxPoolSize: isProdLike ? 20 : 10,
    minPoolSize: isProdLike ? 2 : 0
  });
  const redisOk = await pingRedis(redis);
  if (!redisOk) {
    throw new Error("Redis connection check failed during API startup");
  }
  const evictionPolicy = await checkRedisEvictionPolicy(redis);
  if (isProdLike && env.REDIS_DEPLOYMENT_MODE === "private_docker" && evictionPolicy !== "noeviction") {
    throw new Error(
      `Redis maxmemory-policy must be "noeviction" in ${env.NODE_ENV} private_docker mode (received "${evictionPolicy ?? "unknown"}").`
    );
  }
  if (evictionPolicy && evictionPolicy !== "noeviction") {
    console.warn(
      `[api] WARNING: Redis maxmemory-policy is "${evictionPolicy}" (expected "noeviction" for BullMQ reliability).`
    );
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

  const isE2eTestMode = env.NODE_ENV === "test" && env.E2E_TEST_MODE;
  const effectiveGlobalMax = isE2eTestMode
    ? Math.max(env.GLOBAL_RATE_LIMIT_MAX, 2000)
    : env.GLOBAL_RATE_LIMIT_MAX;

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
    trustProxy: env.TRUST_PROXY_PARSED,
    globalRateLimit: {
      windowSeconds: env.GLOBAL_RATE_LIMIT_WINDOW_SECONDS,
      maxRequests: effectiveGlobalMax
    },
    adminRateLimit: {
      readWindowSeconds: env.ADMIN_RATE_LIMIT_WINDOW_SECONDS,
      readMaxRequests: env.ADMIN_RATE_LIMIT_MAX,
      mutationWindowSeconds: env.ADMIN_MUTATION_RATE_LIMIT_WINDOW_SECONDS,
      mutationMaxRequests: env.ADMIN_MUTATION_RATE_LIMIT_MAX
    },
    ...(isE2eTestMode ? { authRateLimit: { registerMaxRequests: 100 } } : {}),
    blockDisposableEmails: env.BLOCK_DISPOSABLE_EMAILS,
    extraDisposableEmailDomains: env.EXTRA_DISPOSABLE_EMAIL_DOMAINS.split(",")
      .map((d) => d.trim())
      .filter(Boolean),
    rateLimitStore: createRedisRateLimitStore(redis, env.RATE_LIMIT_KEY_PREFIX),
    enqueueEmail: async (payload) => {
      await enqueueEmailJob(emailQueue, payload);
    },
    enqueueHumanization: async (payload) => {
      await enqueueHumanizationJob(humanizationQueue, payload);
    },
    enqueuePlanExpiry: async (payload, delayMs) => {
      await enqueuePlanExpiryReminder(maintenanceQueue, payload, delayMs);
    },
    enqueueAccountDeletion: async (payload) => {
      await enqueueAccountDeletion(maintenanceQueue, payload);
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

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[api] received ${signal}, shutting down...`);

    const forceTimer = setTimeout(() => {
      console.error("[api] graceful shutdown timed out; forcing exit.");
      process.exit(1);
    }, 15_000);
    forceTimer.unref();

    server.close(async () => {
      await Promise.allSettled([
        emailQueue.close(),
        humanizationQueue.close(),
        maintenanceQueue.close()
      ]);
      await Promise.allSettled([
        disconnectDatabase(),
        redis.quit(),
        flushApiSentry(2000)
      ]);
      clearTimeout(forceTimer);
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
