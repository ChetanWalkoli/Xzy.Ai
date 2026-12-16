import { unlink, writeFile } from "node:fs/promises";
import { Worker } from "bullmq";
import { GeminiProvider, type AIProvider } from "@xzy/ai";
import {
  CreditWalletModel,
  CreditsService,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import { RazorpayHttpClient, createEmailService } from "@xzy/integrations";
import {
  QUEUE_NAMES,
  checkRedisEvictionPolicy,
  createEmailQueue,
  createHumanizationQueue,
  createRedisConnection,
  enqueueEmailJob,
  pingRedis,
  sanitizeSensitiveText,
  type EmailJobPayload,
  type HumanizationJobPayload,
  type MaintenanceJobPayload
} from "@xzy/queues";
import { loadWorkerEnv } from "./config/env.js";
import { createEmailJobProcessor } from "./processors/email.processor.js";
import { createHumanizerJobProcessor } from "./processors/humanizer.processor.js";
import {
  createAccountDeletionProcessor,
  recoverPendingDeletionRequests
} from "./processors/deletion.processor.js";
import {
  createPlanExpiryReminderProcessor,
  emitWorkerNotification
} from "./processors/notification.processor.js";
import {
  reconcilePendingPayments,
  recoverStaleHumanizationJobs,
  relayPendingOutboxEvents
} from "./processors/recovery.processor.js";
import {
  captureWorkerException,
  flushWorkerSentry,
  initWorkerSentry
} from "./utils/sentry.js";

const WORKER_HEARTBEAT_PATH = "/tmp/worker-heartbeat";

async function startWorker(): Promise<void> {
  const env = loadWorkerEnv();
  initWorkerSentry({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    release: env.SENTRY_RELEASE,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE
  });
  const redis = createRedisConnection(env.REDIS_URL);

  const isProdLike = env.NODE_ENV === "production" || env.NODE_ENV === "staging";
  await connectDatabase(env.MONGODB_URI, {
    maxPoolSize: isProdLike ? 15 : 10,
    minPoolSize: isProdLike ? 2 : 0
  });
  const redisReady = await pingRedis(redis);
  if (!redisReady) {
    throw new Error("Redis connection check failed during worker startup");
  }
  const evictionPolicy = await checkRedisEvictionPolicy(redis);
  if (isProdLike && env.REDIS_DEPLOYMENT_MODE === "private_docker" && evictionPolicy !== "noeviction") {
    throw new Error(
      `Redis maxmemory-policy must be "noeviction" in ${env.NODE_ENV} private_docker mode (received "${evictionPolicy ?? "unknown"}").`
    );
  }
  if (evictionPolicy && evictionPolicy !== "noeviction") {
    console.warn(
      `[worker] WARNING: Redis maxmemory-policy is "${evictionPolicy}" (expected "noeviction" for BullMQ reliability).`
    );
  }

  const emailService = createEmailService({
    provider: env.EMAIL_PROVIDER,
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    from: env.SMTP_FROM,
    user: env.SMTP_USER || undefined,
    pass: env.SMTP_PASS || undefined
  });

  const emailWorker = new Worker<EmailJobPayload>(
    QUEUE_NAMES.emailJobs,
    createEmailJobProcessor(emailService),
    {
      connection: redis,
      concurrency: 5
    }
  );

  emailWorker.on("failed", (job, err) => {
    captureWorkerException(err, { queue: QUEUE_NAMES.emailJobs, jobId: job?.id ?? "unknown" });
    console.error(
      `[worker:email] job failed id=${job?.id ?? "unknown"} attempt=${job?.attemptsMade ?? 0}: ${sanitizeSensitiveText(err.message)}`
    );
  });

  const creditsService = new CreditsService({
    creditRolloverEnabled: env.CREDIT_ROLLOVER_ENABLED
  });
  const emailQueue = createEmailQueue(redis);
  const enqueueEmail = async (payload: EmailJobPayload): Promise<void> => {
    await enqueueEmailJob(emailQueue, payload);
  };
  const humanizationQueue = createHumanizationQueue(redis, env.HUMANIZATION_MAX_RETRIES);

  const planExpiryProcessor = createPlanExpiryReminderProcessor(enqueueEmail);
  const accountDeletionProcessor = createAccountDeletionProcessor({
    creditsService,
    enqueueEmail
  });

  const maintenanceWorker = new Worker<MaintenanceJobPayload>(
    QUEUE_NAMES.maintenanceJobs,
    async (job) => {
      if (job.name === "account-deletion") {
        return accountDeletionProcessor(job as Parameters<typeof accountDeletionProcessor>[0]);
      }
      return planExpiryProcessor(job as Parameters<typeof planExpiryProcessor>[0]);
    },
    {
      connection: redis,
      concurrency: 3
    }
  );
  maintenanceWorker.on("failed", (job, err) => {
    console.error(`[worker:maintenance] job failed id=${job?.id ?? "unknown"}: ${err.message}`);
  });

  let humanizerWorker: Worker<HumanizationJobPayload> | null = null;
  if (env.GEMINI_API_KEY.trim()) {
    const aiProvider: AIProvider = new GeminiProvider({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL,
      defaultTimeoutMs: env.HUMANIZATION_TIMEOUT_MS,
      qualityEvalEnabled: env.HUMANIZATION_QUALITY_EVAL_ENABLED
    });

    humanizerWorker = new Worker<HumanizationJobPayload>(
      QUEUE_NAMES.humanizerJobs,
      createHumanizerJobProcessor({
        aiProvider,
        creditsService,
        maxRetries: env.HUMANIZATION_MAX_RETRIES,
        timeoutMs: env.HUMANIZATION_TIMEOUT_MS,
        onJobCompleted: async ({ userId }) => {
          const wallet = await CreditWalletModel.findOne({ userId });
          if (!wallet) return;
          const available = wallet.planCredits + wallet.promoCredits;
          if (available <= env.LOW_CREDITS_THRESHOLD) {
            const utcDay = new Date().toISOString().slice(0, 10);
            await emitWorkerNotification(
              {
                userId,
                type: "low_credits",
                title: "Low credit balance",
                message: `You have ${available} credit${available === 1 ? "" : "s"} remaining.`,
                actionUrl: "/credits",
                dedupeKey: `low-cr:${userId}:${utcDay}`,
                emailSubject: "Your xzy.ai credits are running low",
                emailSummary: `Your available balance is now ${available} credit${available === 1 ? "" : "s"}.`,
                preferenceCategory: "product"
              },
              enqueueEmail
            );
          }
        },
        onJobFailed: async ({ userId, jobId, errorCode }) => {
          await emitWorkerNotification(
            {
              userId,
              type: "job_failed",
              title: "Humanization job failed",
              message: `Job ${jobId} failed (${errorCode}) and your reserved credits were refunded.`,
              actionUrl: "/humanizer/history",
              dedupeKey: `job-fail:${jobId}`,
              emailSubject: "xzy.ai humanization job failed",
              emailSummary: `Humanization job ${jobId} failed (${errorCode}). Your reserved credits were automatically refunded.`,
              preferenceCategory: "product"
            },
            enqueueEmail
          );
        }
      }),
      {
        connection: redis,
        concurrency: env.HUMANIZATION_CONCURRENCY
      }
    );

    humanizerWorker.on("failed", (job, err) => {
      console.error(
        JSON.stringify({
          service: "worker:humanizer",
          event: "bullmq_job_failed",
          jobId: job?.data?.jobId ?? "unknown",
          attempt: job?.attemptsMade ?? 0,
          errorMessage: err.message
        })
      );
    });
  } else {
    console.warn(
      "[worker] GEMINI_API_KEY is not set; humanizer-jobs worker disabled in development."
    );
  }

  const outboxTimer = setInterval(() => {
    void relayPendingOutboxEvents(humanizationQueue).catch((err) => {
      console.error("[worker:recovery] outbox relay error:", err);
    });
  }, 10_000);

  const staleTimer = setInterval(() => {
    void recoverStaleHumanizationJobs(creditsService, env.HUMANIZATION_STALE_MS).catch((err) => {
      console.error("[worker:recovery] stale recovery error:", err);
    });
  }, 60_000);

  const razorpayClient =
    env.RAZORPAY_KEY_ID.trim() && env.RAZORPAY_KEY_SECRET.trim()
      ? new RazorpayHttpClient({
          keyId: env.RAZORPAY_KEY_ID.trim(),
          keySecret: env.RAZORPAY_KEY_SECRET.trim(),
          webhookSecret: ""
        })
      : null;

  const paymentReconcileTimer = setInterval(() => {
    void reconcilePendingPayments({
      creditsService,
      razorpay: razorpayClient
    }).catch((err) => {
      console.error("[worker:recovery] payment reconciliation error:", err);
    });
  }, 120_000);

  const deletionRecoveryTimer = setInterval(() => {
    void recoverPendingDeletionRequests({
      creditsService,
      enqueueEmail
    }).catch((err) => {
      console.error("[worker:recovery] deletion recovery error:", err);
    });
  }, 60_000);

  const writeHeartbeat = async (): Promise<void> => {
    try {
      await writeFile(WORKER_HEARTBEAT_PATH, String(Date.now()), "utf8");
    } catch {
      // Non-fatal on platforms without /tmp (e.g. Windows local dev)
    }
  };
  await writeHeartbeat();
  const heartbeatTimer = setInterval(() => {
    void writeHeartbeat();
  }, 15_000);

  console.log(
    `[worker] connected (${env.NODE_ENV}); listening on ${QUEUE_NAMES.emailJobs}, ${QUEUE_NAMES.maintenanceJobs}${humanizerWorker ? `, ${QUEUE_NAMES.humanizerJobs}` : ""}`
  );

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[worker] received ${signal}, shutting down...`);

    const forceTimer = setTimeout(() => {
      console.error("[worker] graceful shutdown timed out; forcing exit.");
      process.exit(1);
    }, 25_000);
    forceTimer.unref();

    clearInterval(heartbeatTimer);
    clearInterval(outboxTimer);
    clearInterval(staleTimer);
    clearInterval(paymentReconcileTimer);
    clearInterval(deletionRecoveryTimer);

    // 1) Remove readiness heartbeat and drain active BullMQ workers BEFORE closing Redis.
    await Promise.allSettled([
      unlink(WORKER_HEARTBEAT_PATH).catch(() => undefined),
      emailWorker.close(),
      maintenanceWorker.close(),
      ...(humanizerWorker ? [humanizerWorker.close()] : [])
    ]);

    // 2) Close outbound queues, database, Redis connection, and flush Sentry.
    await Promise.allSettled([emailQueue.close(), humanizationQueue.close()]);
    await Promise.allSettled([
      disconnectDatabase(),
      redis.quit(),
      flushWorkerSentry(2000)
    ]);

    clearTimeout(forceTimer);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

startWorker().catch((error) => {
  console.error("[worker] failed to start:", error);
  process.exit(1);
});
