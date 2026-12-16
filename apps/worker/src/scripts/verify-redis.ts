import { existsSync, readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Queue, Worker } from "bullmq";
import dotenv from "dotenv";
import {
  assertSafeRedisUrlForEnvironment,
  checkRedisEvictionPolicy,
  createRedisConnection,
  parseRedisUrlSummary,
  pingRedis,
  redactRedisUrl,
  type RedisDeploymentMode
} from "@xzy/queues";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../../..");

function loadTargetRedisConfig(envFileArg: string): {
  redisUrl: string;
  deploymentMode: RedisDeploymentMode;
} {
  const candidatePath = resolve(repoRoot, envFileArg);
  if (!existsSync(candidatePath)) {
    throw new Error(`Environment file "${envFileArg}" not found at repository root.`);
  }
  const parsed = dotenv.parse(readFileSync(candidatePath, "utf8"));
  const url = (parsed.REDIS_URL ?? "").trim();
  if (!url) {
    throw new Error(`REDIS_URL is missing or empty in "${envFileArg}".`);
  }
  const rawMode = (parsed.REDIS_DEPLOYMENT_MODE ?? "managed_tls").trim();
  const deploymentMode: RedisDeploymentMode =
    rawMode === "private_docker" ? "private_docker" : "managed_tls";
  return { redisUrl: url, deploymentMode };
}

function parseInfoField(infoText: string, field: string): string | null {
  const regex = new RegExp(`^${field}:([^\\r\\n]+)`, "m");
  const match = infoText.match(regex);
  return match?.[1]?.trim() ?? null;
}

async function runConnectivityCheck(
  redisUrl: string,
  deploymentMode: RedisDeploymentMode
): Promise<{
  tlsOk: boolean;
  pingOk: boolean;
  redisVersion: string | null;
  evictionPolicy: string | null;
  evictionSource: string;
}> {
  const summary = assertSafeRedisUrlForEnvironment(redisUrl, "production", deploymentMode);

  // 1) DNS resolution
  const dnsResult = await lookup(summary.hostname);
  console.log(
    JSON.stringify({
      stage: "dns_resolution",
      status: "PASS",
      addressFamily: `IPv${dnsResult.family}`,
      isLocalhost: summary.isLocalhost,
      isTls: summary.isTls,
      hasAuth: summary.hasAuth
    })
  );

  // 2) TLS + Auth + PING + Server Info + Eviction Policy
  const redis = createRedisConnection(redisUrl);
  try {
    await redis.connect();
    const pingOk = await pingRedis(redis);

    let redisVersion: string | null = null;
    let maxmemoryPolicyFromInfo: string | null = null;
    try {
      const serverInfo = await redis.info("server");
      redisVersion = parseInfoField(serverInfo, "redis_version");
    } catch {
      redisVersion = null;
    }

    try {
      const memInfo = await redis.info("memory");
      maxmemoryPolicyFromInfo = parseInfoField(memInfo, "maxmemory_policy");
    } catch {
      maxmemoryPolicyFromInfo = null;
    }

    const configPolicy = await checkRedisEvictionPolicy(redis);
    const evictionPolicy = configPolicy ?? maxmemoryPolicyFromInfo;
    const evictionSource = configPolicy
      ? "CONFIG GET maxmemory-policy"
      : maxmemoryPolicyFromInfo
        ? "INFO memory (maxmemory_policy)"
        : "UNAVAILABLE_RESTRICTED";

    const isNoEviction = evictionPolicy === "noeviction";

    console.log(
      JSON.stringify(
        {
          mode: "connect",
          status: pingOk && isNoEviction ? "PASS" : "BLOCKED",
          tlsVerified: summary.isTls,
          authVerified: summary.hasAuth && pingOk,
          pingOk,
          redisVersion,
          evictionPolicy,
          evictionSource,
          noEvictionCompliant: isNoEviction
        },
        null,
        2
      )
    );

    if (!pingOk || !isNoEviction) {
      process.exitCode = 1;
    }

    return {
      tlsOk: summary.isTls,
      pingOk,
      redisVersion,
      evictionPolicy,
      evictionSource
    };
  } finally {
    try {
      await redis.quit();
    } catch {
      redis.disconnect();
    }
  }
}

async function runBullMqCompatibilityCheck(redisUrl: string): Promise<void> {
  assertSafeRedisUrlForEnvironment(redisUrl, "production");

  const uniquePrefix = `xzy_verify_bullmq_${Date.now()}`;
  const queueName = "phase2-connectivity-check";

  const queueConn = createRedisConnection(redisUrl);
  const workerConn = createRedisConnection(redisUrl);

  const queue = new Queue<{ probeId: string }>(queueName, {
    connection: queueConn,
    prefix: uniquePrefix
  });

  let processedProbeId: string | null = null;
  let resolveDone!: () => void;
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const worker = new Worker<{ probeId: string }>(
    queueName,
    async (job) => {
      processedProbeId = job.data.probeId;
      return { ok: true };
    },
    {
      connection: workerConn,
      prefix: uniquePrefix,
      concurrency: 1
    }
  );

  worker.on("completed", () => {
    resolveDone();
  });

  try {
    await worker.waitUntilReady();
    const probeId = `probe_${Date.now()}`;
    await queue.add("ping-job", { probeId }, { removeOnComplete: true, removeOnFail: true });

    await Promise.race([
      donePromise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Timed out waiting for isolated BullMQ probe job")), 15_000)
      )
    ]);

    const counts = await queue.getJobCounts("waiting", "active", "completed", "failed");

    // Clean up ONLY our isolated temporary test queue under uniquePrefix (never touches production queues)
    await worker.close();
    await queue.obliterate({ force: true });
    await queue.close();

    console.log(
      JSON.stringify(
        {
          mode: "verify-bullmq",
          isolatedPrefix: uniquePrefix,
          productionQueuesTouched: false,
          jobProcessed: processedProbeId === probeId,
          postJobCounts: counts,
          cleanupCompleted: true,
          status: processedProbeId === probeId ? "PASS" : "FAIL"
        },
        null,
        2
      )
    );

    if (processedProbeId !== probeId) {
      process.exitCode = 1;
    }
  } finally {
    await Promise.allSettled([worker.close(), queue.close()]);
    await Promise.allSettled([queueConn.quit(), workerConn.quit()]);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const envFileArg =
    args.find((a) => a.startsWith("--target-env="))?.split("=")[1] ?? ".env.production";
  const doConnect = args.includes("--connect");
  const doBullMq = args.includes("--verify-bullmq");

  if (!doConnect && !doBullMq) {
    console.error(
      "Usage: tsx src/scripts/verify-redis.ts [--target-env=.env.production] (--connect | --verify-bullmq)"
    );
    process.exitCode = 1;
    return;
  }

  try {
    const { redisUrl, deploymentMode } = loadTargetRedisConfig(envFileArg);
    const summary = parseRedisUrlSummary(redisUrl);
    if (doConnect) {
      await runConnectivityCheck(redisUrl, deploymentMode);
    }
    if (doBullMq && process.exitCode !== 1) {
      await runBullMqCompatibilityCheck(redisUrl);
    }
    if (deploymentMode === "managed_tls" && !summary.isTls) {
      process.exitCode = 1;
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactRedisUrl(rawMsg);
    console.error(JSON.stringify({ status: "BLOCKED_OR_FAIL", error: safeMsg }, null, 2));
    process.exitCode = 1;
  }
}

void main();
