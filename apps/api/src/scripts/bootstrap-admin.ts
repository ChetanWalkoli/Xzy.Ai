import "dotenv/config";
import { z } from "zod";
import { UserModel, connectDatabase, disconnectDatabase } from "@xzy/database";
import { emailSchema, passwordSchema } from "@xzy/validation";
import { loadApiEnv } from "../config/env.js";
import { hashPassword } from "../utils/crypto.js";

const bootstrapSchema = z.object({
  ADMIN_BOOTSTRAP_NAME: z.string().trim().min(2).max(100).default("Platform Administrator"),
  ADMIN_BOOTSTRAP_EMAIL: emailSchema,
  ADMIN_BOOTSTRAP_PASSWORD: passwordSchema
});

async function run(): Promise<void> {
  const apiEnv = loadApiEnv();
  const parsed = bootstrapSchema.safeParse(process.env);

  if (!parsed.success) {
    console.error("[bootstrap-admin] Missing or invalid ADMIN_BOOTSTRAP_EMAIL / ADMIN_BOOTSTRAP_PASSWORD env vars.");
    process.exit(1);
  }

  await connectDatabase(apiEnv.MONGODB_URI);

  try {
    const existing = await UserModel.findOne({
      emailNormalized: parsed.data.ADMIN_BOOTSTRAP_EMAIL
    });

    if (existing) {
      console.error("[bootstrap-admin] An account with that email already exists. Aborting.");
      process.exit(1);
    }

    const passwordHash = await hashPassword(parsed.data.ADMIN_BOOTSTRAP_PASSWORD, {
      memoryCost: apiEnv.ARGON2_MEMORY_COST,
      timeCost: apiEnv.ARGON2_TIME_COST,
      parallelism: apiEnv.ARGON2_PARALLELISM
    });

    await UserModel.create({
      name: parsed.data.ADMIN_BOOTSTRAP_NAME,
      email: parsed.data.ADMIN_BOOTSTRAP_EMAIL,
      emailNormalized: parsed.data.ADMIN_BOOTSTRAP_EMAIL,
      passwordHash,
      role: "admin",
      status: "active",
      emailVerifiedAt: new Date(),
      acceptedTermsAt: new Date()
    });

    console.log(
      `[bootstrap-admin] Admin account created for ${parsed.data.ADMIN_BOOTSTRAP_EMAIL}. TOTP MFA enrollment is required on first login.`
    );
  } finally {
    await disconnectDatabase();
  }
}

void run();
