import {
  PlanModel,
  connectDatabase,
  disconnectDatabase,
  isProductionDatabaseTarget
} from "@xzy/database";
import { loadApiEnv } from "../config/env.js";

// Initial configurable catalog; paid tier prices/credits are launch placeholders (UNRES-001).
export const DEFAULT_PLANS = [
  {
    name: "Free",
    slug: "free",
    description: "Get started with xzy.ai using an initial allocation of writing credits.",
    priceInPaise: 0,
    currency: "INR",
    billingInterval: "none" as const,
    durationDays: 0,
    credits: 100,
    wordLimit: 500,
    maxCustomInstructionChars: 150,
    maxDocumentVersions: 5,
    features: [
      "100 initial credits",
      "Up to 500 words per humanization job",
      "Limited custom writing instructions",
      "Basic document history"
    ],
    isActive: true,
    isPublic: true,
    sortOrder: 0
  },
  {
    name: "Pro",
    slug: "pro",
    description: "30-day prepaid pass for regular writers, creators, and freelancers.",
    priceInPaise: 29900, // Placeholder: ₹299
    currency: "INR",
    billingInterval: "one_time_30d" as const,
    durationDays: 30,
    credits: 1000, // Placeholder
    wordLimit: 2500,
    maxCustomInstructionChars: 1000,
    maxDocumentVersions: 25,
    features: [
      "1,000 credits for 30 days",
      "Up to 2,500 words per humanization job",
      "Full custom writing instructions",
      "Extended document history"
    ],
    isActive: true,
    isPublic: true,
    sortOrder: 1
  },
  {
    name: "Business",
    slug: "business",
    description: "30-day high-volume prepaid pass for teams and agencies.",
    priceInPaise: 99900, // Placeholder: ₹999
    currency: "INR",
    billingInterval: "one_time_30d" as const,
    durationDays: 30,
    credits: 5000, // Placeholder
    wordLimit: 5000,
    maxCustomInstructionChars: 1000,
    maxDocumentVersions: 50,
    features: [
      "5,000 credits for 30 days",
      "Up to 5,000 words per humanization job",
      "Full custom writing instructions",
      "Extended document history"
    ],
    isActive: true,
    isPublic: true,
    sortOrder: 2
  }
];

export async function seedDefaultPlans(): Promise<void> {
  for (const plan of DEFAULT_PLANS) {
    await PlanModel.updateOne(
      { slug: plan.slug },
      { $setOnInsert: plan },
      { upsert: true }
    );
  }
}

async function run(): Promise<void> {
  const env = loadApiEnv();
  if (isProductionDatabaseTarget(env.MONGODB_URI, env.NODE_ENV)) {
    console.error(
      "[seed-plans] Refusing to seed placeholder plans into a production or Atlas database. Configure approved commercial plans explicitly after UNRES-001 sign-off."
    );
    process.exitCode = 1;
    return;
  }
  await connectDatabase(env.MONGODB_URI);
  try {
    await seedDefaultPlans();
    console.log("[seed-plans] Default plans ensured (free, pro, business).");
  } finally {
    await disconnectDatabase();
  }
}

const isDirectExecution = process.argv[1]?.endsWith("seed-plans.ts") || process.argv[1]?.endsWith("seed-plans.js");
if (isDirectExecution) {
  void run();
}
