import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: resolve(__dirname, "../../../../.env") });
dotenv.config();

const workerEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27018/xzy_ai?replicaSet=rs0"),
  REDIS_URL: z.string().min(1).default("redis://127.0.0.1:6380"),
  EMAIL_PROVIDER: z.enum(["smtp"]).default("smtp"),
  SMTP_HOST: z.string().min(1).default("127.0.0.1"),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  SMTP_USER: z.string().optional().default(""),
  SMTP_PASS: z.string().optional().default(""),
  SMTP_FROM: z.string().min(1).default("no-reply@xzy.ai"),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().min(1).default("gemini-3.5-flash-lite"),
  HUMANIZATION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  HUMANIZATION_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  HUMANIZATION_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(5),
  HUMANIZATION_STALE_MS: z.coerce.number().int().min(10000).max(3600000).default(300000),
  HUMANIZATION_QUALITY_EVAL_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  RAZORPAY_KEY_ID: z.string().optional().default(""),
  RAZORPAY_KEY_SECRET: z.string().optional().default(""),
  CREDIT_ROLLOVER_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  LOW_CREDITS_THRESHOLD: z.coerce.number().int().min(0).max(10000).default(10),
  SENTRY_DSN: z.string().optional().default(""),
  SENTRY_RELEASE: z.string().optional().default(""),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.05)
});

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function loadWorkerEnv(raw: NodeJS.ProcessEnv = process.env): WorkerEnv {
  const parsed = workerEnvSchema.parse(raw);
  if (parsed.NODE_ENV === "production" && !parsed.GEMINI_API_KEY.trim()) {
    throw new Error("GEMINI_API_KEY is required in production");
  }
  return parsed;
}
