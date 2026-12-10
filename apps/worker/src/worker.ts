import { Worker } from "bullmq";
import { GeminiProvider, type AIProvider } from "@xzy/ai";
import { CreditsService, connectDatabase, disconnectDatabase } from "@xzy/database";
import { RazorpayHttpClient, createEmailService } from "@xzy/integrations";
import {
  QUEUE_NAMES,
  createHumanizationQueue,
  createRedisConnection,
  pingRedis,
  type EmailJobPayload,
  type HumanizationJobPayload
} from "@xzy/queues";
import { loadWorkerEnv } from "./config/env.js";
import { createEmailJobProcessor } from "./processors/email.processor.js";
import { createHumanizerJobProcessor } from "./processors/humanizer.processor.js";
import {
  reconcilePendingPayments,
  recoverStaleHumanizationJobs,
  relayPendingOutboxEvents
} from "./processors/recovery.processor.js";

async function startWorker(): Promise<void> {
  const env = loadWorkerEnv();
  const redis = createRedisConnection(env.REDIS_URL);

  await connectDatabase(env.MONGODB_URI);
  const redisReady = await pingRedis(redis);
  if (!redisReady) {
    throw new Error("Redis connection check failed during worker startup");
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
    console.error(
      `[worker:email] job failed id=${job?.id ?? "unknown"} attempt=${job?.attemptsMade ?? 0}: ${err.message}`
    );
  });

  const creditsService = new CreditsService({
    creditRolloverEnabled: env.CREDIT_ROLLOVER_ENABLED
  });
  const humanizationQueue = createHumanizationQueue(redis, env.HUMANIZATION_MAX_RETRIES);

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
        timeoutMs: env.HUMANIZATION_TIMEOUT_MS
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

  console.log(
    `[worker] connected (${env.NODE_ENV}); listening on ${QUEUE_NAMES.emailJobs}${humanizerWorker ? `, ${QUEUE_NAMES.humanizerJobs}` : ""}`
  );

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[worker] received ${signal}, shutting down...`);
    clearInterval(outboxTimer);
    clearInterval(staleTimer);
    clearInterval(paymentReconcileTimer);
    await Promise.allSettled([
      emailWorker.close(),
      ...(humanizerWorker ? [humanizerWorker.close()] : []),
      humanizationQueue.close(),
      disconnectDatabase(),
      redis.quit()
    ]);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

startWorker().catch((error) => {
  console.error("[worker] failed to start:", error);
  process.exit(1);
});
