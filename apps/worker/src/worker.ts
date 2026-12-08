import { Worker } from "bullmq";
import { connectDatabase, disconnectDatabase } from "@xzy/database";
import { createEmailService } from "@xzy/integrations";
import { QUEUE_NAMES, createRedisConnection, pingRedis, type EmailJobPayload } from "@xzy/queues";
import { loadWorkerEnv } from "./config/env.js";
import { createEmailJobProcessor } from "./processors/email.processor.js";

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

  console.log(`[worker] connected (${env.NODE_ENV}); listening on ${QUEUE_NAMES.emailJobs}`);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[worker] received ${signal}, shutting down...`);
    await Promise.allSettled([emailWorker.close(), disconnectDatabase(), redis.quit()]);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

startWorker().catch((error) => {
  console.error("[worker] failed to start:", error);
  process.exit(1);
});
