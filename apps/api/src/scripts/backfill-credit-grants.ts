import {
  backfillLegacyCreditGrants,
  connectDatabase,
  disconnectDatabase,
  getDatabaseName,
  isProductionDatabaseTarget
} from "@xzy/database";
import { loadApiEnv } from "../config/env.js";

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const execute = args.has("--execute");
  const allowProduction = args.has("--allow-production");
  const env = loadApiEnv();
  const targetingProduction = isProductionDatabaseTarget(env.MONGODB_URI, env.NODE_ENV);

  if (execute && targetingProduction && !allowProduction) {
    console.error(
      "[migration:backfill-credit-grants] Refusing to execute write migration in production without --allow-production."
    );
    process.exitCode = 1;
    return;
  }

  if (execute && targetingProduction && allowProduction) {
    console.warn(
      "[migration:backfill-credit-grants] WARNING: Executing legacy credit grant backfill against PRODUCTION database."
    );
  }

  await connectDatabase(env.MONGODB_URI);
  try {
    const dbName = getDatabaseName();
    const result = await backfillLegacyCreditGrants({ dryRun: !execute });
    console.log(
      "[migration:backfill-credit-grants]",
      JSON.stringify({
        environment: env.NODE_ENV,
        database: dbName,
        mode: execute ? "EXECUTE" : "DRY_RUN",
        ...result
      })
    );
  } finally {
    await disconnectDatabase();
  }
}

void main();
