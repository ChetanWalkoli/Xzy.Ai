import "dotenv/config";
import { z } from "zod";

const workerEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27018/xzy_ai?replicaSet=rs0"),
  REDIS_URL: z.string().min(1).default("redis://127.0.0.1:6379")
});

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function loadWorkerEnv(raw: NodeJS.ProcessEnv = process.env): WorkerEnv {
  return workerEnvSchema.parse(raw);
}
