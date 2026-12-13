import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import {
  assertSafeMongoUriForEnvironment,
  connectDatabase,
  disconnectDatabase,
  getDatabaseName,
  mongoose,
  parseMongoUriSummary,
  pingDatabase,
  redactMongoUri,
  withMongoTransaction
} from "@xzy/database";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../../..");

function loadTargetMongoUri(envFileArg: string): { uri: string; source: string } {
  if (process.env.ATLAS_VERIFY_MONGODB_URI?.trim()) {
    return { uri: process.env.ATLAS_VERIFY_MONGODB_URI.trim(), source: "ATLAS_VERIFY_MONGODB_URI" };
  }

  const candidatePath = resolve(repoRoot, envFileArg);
  if (!existsSync(candidatePath)) {
    throw new Error(`Environment file "${envFileArg}" was not found at repository root.`);
  }

  const parsed = dotenv.parse(readFileSync(candidatePath, "utf8"));
  const uri = (parsed.MONGODB_URI ?? "").trim();
  if (!uri) {
    throw new Error(`MONGODB_URI is missing or empty in "${envFileArg}".`);
  }

  return { uri, source: envFileArg };
}

function keySignature(keyObj: Record<string, unknown>): string {
  return JSON.stringify(
    Object.entries(keyObj).map(([k, v]) => [k, v])
  );
}

async function runConnectivityCheck(uri: string): Promise<void> {
  const summary = assertSafeMongoUriForEnvironment(uri, "production");

  await connectDatabase(uri, {
    maxPoolSize: 5,
    minPoolSize: 1,
    autoIndex: false
  });

  try {
    const pingOk = await pingDatabase();
    const dbName = getDatabaseName();
    const readyState = mongoose.connection.readyState;
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error("Mongoose database handle is unavailable.");
    }

    const hello = await db.admin().command({ hello: 1 });
    const collections = await db.listCollections().toArray();
    const counts: Record<string, number> = {};
    for (const col of collections) {
      counts[col.name] = await db.collection(col.name).estimatedDocumentCount();
    }

    const clientOptions = (
      mongoose.connection.getClient() as unknown as {
        options?: {
          tls?: boolean;
          retryWrites?: boolean;
          retryReads?: boolean;
          maxPoolSize?: number;
          minPoolSize?: number;
        };
      }
    ).options;

    console.log(
      JSON.stringify(
        {
          mode: "connect",
          status: pingOk && readyState === 1 ? "PASS" : "FAIL",
          uriSummary: {
            protocol: summary.protocol,
            isAtlasHost: summary.isAtlasHost,
            isLocalhost: summary.isLocalhost,
            databaseName: summary.databaseName,
            tlsDisabled: summary.tlsDisabled
          },
          connection: {
            readyState,
            pingOk,
            databaseName: dbName,
            tlsEnabled: Boolean(clientOptions?.tls),
            retryWrites: Boolean(clientOptions?.retryWrites),
            retryReads: Boolean(clientOptions?.retryReads),
            maxPoolSize: clientOptions?.maxPoolSize ?? null,
            minPoolSize: clientOptions?.minPoolSize ?? null,
            isWritablePrimary: Boolean(hello.isWritablePrimary),
            replicaSetName: typeof hello.setName === "string" ? hello.setName : null,
            maxWireVersion: typeof hello.maxWireVersion === "number" ? hello.maxWireVersion : null
          },
          collectionsCount: collections.length,
          collectionDocCounts: counts
        },
        null,
        2
      )
    );
  } finally {
    await disconnectDatabase();
  }
}

async function runIndexAudit(uri: string, ensureMissing: boolean): Promise<void> {
  assertSafeMongoUriForEnvironment(uri, "production");

  await connectDatabase(uri, {
    maxPoolSize: 5,
    minPoolSize: 1,
    autoIndex: false
  });

  try {
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error("Mongoose database handle is unavailable.");
    }

    const models = Object.values(mongoose.models).sort((a, b) =>
      a.collection.collectionName.localeCompare(b.collection.collectionName)
    );

    const existingCollectionNames = new Set(
      (await db.listCollections().toArray()).map((c) => c.name)
    );

    const results: Array<{
      modelName: string;
      collectionName: string;
      collectionExists: boolean;
      schemaIndexCount: number;
      liveIndexCount: number;
      duplicateSchemaDefinitions: string[];
      missingIndexes: Array<{ keys: Record<string, unknown>; unique: boolean; ttlSeconds: number | null }>;
      optionConflicts: Array<{ keys: Record<string, unknown>; reason: string }>;
      ttlIndexes: Array<{ keys: Record<string, unknown>; expireAfterSeconds: number; liveVerified: boolean }>;
      uniqueIndexes: Array<{ keys: Record<string, unknown>; partialFilterExpression: unknown; liveVerified: boolean }>;
    }> = [];

    let totalMissing = 0;
    let totalConflicts = 0;
    let totalDuplicates = 0;

    for (const model of models) {
      const colName = model.collection.collectionName;
      const schemaIndexes = model.schema.indexes();

      // Check for duplicate definitions inside the schema itself
      const seenSchemaKeys = new Set<string>();
      const duplicateSchemaDefinitions: string[] = [];
      for (const [fields] of schemaIndexes) {
        const sig = keySignature(fields as Record<string, unknown>);
        if (seenSchemaKeys.has(sig)) {
          duplicateSchemaDefinitions.push(sig);
        } else {
          seenSchemaKeys.add(sig);
        }
      }
      totalDuplicates += duplicateSchemaDefinitions.length;

      let liveIndexes: Array<{
        name: string;
        key: Record<string, unknown>;
        unique?: boolean;
        expireAfterSeconds?: number;
        partialFilterExpression?: Record<string, unknown>;
      }> = [];

      if (existingCollectionNames.has(colName)) {
        liveIndexes = (await db.collection(colName).indexes()) as typeof liveIndexes;
      }

      const liveByKey = new Map(liveIndexes.map((idx) => [keySignature(idx.key), idx]));

      const missingIndexes: Array<{
        keys: Record<string, unknown>;
        unique: boolean;
        ttlSeconds: number | null;
      }> = [];
      const optionConflicts: Array<{ keys: Record<string, unknown>; reason: string }> = [];
      const ttlIndexes: Array<{
        keys: Record<string, unknown>;
        expireAfterSeconds: number;
        liveVerified: boolean;
      }> = [];
      const uniqueIndexes: Array<{
        keys: Record<string, unknown>;
        partialFilterExpression: unknown;
        liveVerified: boolean;
      }> = [];

      for (const [fields, opts] of schemaIndexes) {
        const keyObj = fields as Record<string, unknown>;
        const sig = keySignature(keyObj);
        const live = liveByKey.get(sig);
        const wantUnique = Boolean(opts.unique);
        const wantTtl = typeof opts.expireAfterSeconds === "number" ? opts.expireAfterSeconds : null;

        if (!live) {
          missingIndexes.push({ keys: keyObj, unique: wantUnique, ttlSeconds: wantTtl });
        } else {
          if (Boolean(live.unique) !== wantUnique) {
            optionConflicts.push({
              keys: keyObj,
              reason: `unique mismatch (schema=${wantUnique}, live=${Boolean(live.unique)})`
            });
          }
          if (wantTtl !== null && live.expireAfterSeconds !== wantTtl) {
            optionConflicts.push({
              keys: keyObj,
              reason: `TTL mismatch (schema=${wantTtl}, live=${String(live.expireAfterSeconds)})`
            });
          }
          if (
            opts.partialFilterExpression &&
            JSON.stringify(opts.partialFilterExpression) !==
              JSON.stringify(live.partialFilterExpression ?? null)
          ) {
            optionConflicts.push({
              keys: keyObj,
              reason: "partialFilterExpression mismatch"
            });
          }
        }

        if (wantTtl !== null) {
          ttlIndexes.push({
            keys: keyObj,
            expireAfterSeconds: wantTtl,
            liveVerified: Boolean(live && live.expireAfterSeconds === wantTtl)
          });
        }
        if (wantUnique) {
          uniqueIndexes.push({
            keys: keyObj,
            partialFilterExpression: opts.partialFilterExpression ?? null,
            liveVerified: Boolean(live && live.unique)
          });
        }
      }

      if (ensureMissing && missingIndexes.length > 0 && optionConflicts.length === 0) {
        // Non-destructive createIndexes() only; never drops existing indexes
        await model.createIndexes();
        existingCollectionNames.add(colName);
      }

      totalMissing += missingIndexes.length;
      totalConflicts += optionConflicts.length;

      results.push({
        modelName: model.modelName,
        collectionName: colName,
        collectionExists: existingCollectionNames.has(colName),
        schemaIndexCount: schemaIndexes.length,
        liveIndexCount: liveIndexes.length,
        duplicateSchemaDefinitions,
        missingIndexes,
        optionConflicts,
        ttlIndexes,
        uniqueIndexes
      });
    }

    console.log(
      JSON.stringify(
        {
          mode: ensureMissing ? "ensure-indexes" : "audit-indexes",
          databaseName: getDatabaseName(),
          modelsAudited: results.length,
          totalDuplicateSchemaDefinitions: totalDuplicates,
          totalMissingIndexes: totalMissing,
          totalOptionConflicts: totalConflicts,
          status:
            totalDuplicates === 0 && totalConflicts === 0 && totalMissing === 0 ? "PASS" : "ATTENTION",
          models: results
        },
        null,
        2
      )
    );
  } finally {
    await disconnectDatabase();
  }
}

async function runIsolatedTransactionTest(uri: string): Promise<void> {
  // Use a dedicated disposable database so production collections in xzy_prod are never written to.
  const isolatedUrl = new URL(uri);
  const prodSummary = parseMongoUriSummary(uri);
  if (!prodSummary.isAtlasHost) {
    throw new Error("Isolated Atlas transaction check expects an Atlas mongodb.net cluster.");
  }
  isolatedUrl.pathname = "/xzy_tx_verify_tmp";

  await connectDatabase(isolatedUrl.toString(), {
    maxPoolSize: 5,
    minPoolSize: 1,
    autoIndex: false
  });

  const runToken = `tx_verify_${Date.now()}`;
  const tempCollectionName = "__phase1_tx_verification";
  let committedDocPresent = false;
  let rolledBackDocAbsent = false;
  let cleanupDeletedCount = 0;

  try {
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error("Mongoose database handle is unavailable.");
    }

    // Ensure collection exists outside transaction (MongoDB Atlas requirement before multi-doc tx on new coll)
    const existing = await db.listCollections({ name: tempCollectionName }).toArray();
    if (existing.length === 0) {
      await db.createCollection(tempCollectionName);
    }
    const coll = db.collection(tempCollectionName);

    // 1) Commit test using the exact same withMongoTransaction() helper used by CreditsService & PaymentFulfillmentService
    await withMongoTransaction(async (session) => {
      await coll.insertOne(
        { runToken, kind: "commit_test", createdAt: new Date() },
        { session }
      );
    });
    committedDocPresent =
      (await coll.countDocuments({ runToken, kind: "commit_test" })) === 1;

    // 2) Abort / rollback test
    let caughtExpectedRollback = false;
    try {
      await withMongoTransaction(async (session) => {
        await coll.insertOne(
          { runToken, kind: "rollback_test", createdAt: new Date() },
          { session }
        );
        throw new Error("INTENTIONAL_ROLLBACK_TEST");
      });
    } catch (err) {
      if (err instanceof Error && err.message === "INTENTIONAL_ROLLBACK_TEST") {
        caughtExpectedRollback = true;
      } else {
        throw err;
      }
    }

    rolledBackDocAbsent =
      caughtExpectedRollback &&
      (await coll.countDocuments({ runToken, kind: "rollback_test" })) === 0;

    // 3) Clean up only our temporary verification document
    const delRes = await coll.deleteMany({ runToken });
    cleanupDeletedCount = delRes.deletedCount;

    const passed = committedDocPresent && rolledBackDocAbsent && cleanupDeletedCount === 1;
    console.log(
      JSON.stringify(
        {
          mode: "verify-transactions",
          isolatedDatabase: getDatabaseName(),
          productionDatabaseTouched: false,
          committedDocPresent,
          rolledBackDocAbsent,
          cleanupDeletedCount,
          status: passed ? "PASS" : "FAIL"
        },
        null,
        2
      )
    );

    if (!passed) {
      process.exitCode = 1;
    }
  } finally {
    await disconnectDatabase();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const envFileArg =
    args.find((a) => a.startsWith("--target-env="))?.split("=")[1] ?? ".env.production";
  const doConnect = args.includes("--connect");
  const doAuditIndexes = args.includes("--audit-indexes");
  const doEnsureIndexes = args.includes("--ensure-indexes");
  const doVerifyTx = args.includes("--verify-transactions");

  if (!doConnect && !doAuditIndexes && !doEnsureIndexes && !doVerifyTx) {
    console.error(
      "Usage: tsx src/scripts/verify-atlas.ts [--target-env=.env.production] (--connect | --audit-indexes | --ensure-indexes | --verify-transactions)"
    );
    process.exitCode = 1;
    return;
  }

  try {
    const { uri } = loadTargetMongoUri(envFileArg);
    if (doConnect) {
      await runConnectivityCheck(uri);
    }
    if (doAuditIndexes || doEnsureIndexes) {
      await runIndexAudit(uri, doEnsureIndexes);
    }
    if (doVerifyTx) {
      await runIsolatedTransactionTest(uri);
    }
  } catch (err) {
    const msg = err instanceof Error ? redactMongoUri(err.message) : "Atlas verification failed";
    console.error(JSON.stringify({ status: "FAIL", error: msg }, null, 2));
    process.exitCode = 1;
  }
}

void main();
