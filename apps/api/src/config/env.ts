import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";
import { assertSafeMongoUriForEnvironment } from "@xzy/database";
import { assertSafeRedisUrlForEnvironment } from "@xzy/queues";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../../..");

function loadEnvFilesForNodeEnv(nodeEnv: string): void {
  const candidates =
    nodeEnv === "production"
      ? [resolve(repoRoot, ".env.production")]
      : nodeEnv === "staging"
        ? [resolve(repoRoot, ".env.staging")]
        : nodeEnv === "test"
          ? [resolve(repoRoot, ".env.test")]
          : [resolve(repoRoot, ".env")];

  for (const filePath of candidates) {
    if (existsSync(filePath)) {
      dotenv.config({ path: filePath, override: false });
    }
  }
}

loadEnvFilesForNodeEnv(process.env.NODE_ENV ?? "development");

const DEFAULT_MFA_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

export type TrustProxySetting = boolean | number | string | string[];

const IPV4_OR_CIDR_REGEX =
  /^(?:\d{1,3}\.){3}\d{1,3}(?:\/(?:[0-9]|[1-2][0-9]|3[0-2]))?$/;
const NAMED_PROXY_SUBNETS = new Set(["loopback", "linklocal", "uniquelocal"]);

/**
 * Explicitly parses TRUST_PROXY configuration (SEC-02).
 * Rejects "true" and "*" to prevent blindly trusting arbitrary X-Forwarded-For headers.
 */
export function parseTrustProxy(raw: string): TrustProxySetting {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();

  if (!trimmed || lower === "false" || lower === "0") {
    return false;
  }

  if (lower === "true" || lower === "*") {
    throw new Error(
      'TRUST_PROXY cannot be "true" or "*". Specify an explicit hop count (e.g. "1"), "loopback", or explicit trusted proxy IP/CIDR list.'
    );
  }

  if (/^\d+$/.test(trimmed)) {
    const hops = Number.parseInt(trimmed, 10);
    if (hops < 1 || hops > 10) {
      throw new Error("TRUST_PROXY hop count must be between 1 and 10.");
    }
    return hops;
  }

  const entries = trimmed
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    return false;
  }

  for (const entry of entries) {
    const lc = entry.toLowerCase();
    const valid =
      NAMED_PROXY_SUBNETS.has(lc) || IPV4_OR_CIDR_REGEX.test(entry) || entry === "::1";
    if (!valid) {
      throw new Error(
        `Invalid TRUST_PROXY entry "${entry}". Use hop count (1-10), loopback/linklocal/uniquelocal, or IPv4/CIDR.`
      );
    }
  }

  return entries.length === 1 ? entries[0]! : entries;
}

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}

const apiEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  WEB_BASE_URL: z.string().url().default("http://localhost:5173"),
  ALLOWED_ORIGINS: z.string().default("http://localhost:5173"),
  TRUST_PROXY: z.string().default("false"),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27018/xzy_ai?replicaSet=rs0"),
  REDIS_URL: z.string().min(1).default("redis://127.0.0.1:6380"),
  REDIS_DEPLOYMENT_MODE: z.enum(["managed_tls", "private_docker"]).default("managed_tls"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
  COOKIE_DOMAIN: z.string().optional().default(""),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),
  ARGON2_MEMORY_COST: z.coerce.number().int().min(16384).max(262144).default(65536),
  ARGON2_TIME_COST: z.coerce.number().int().min(2).max(10).default(3),
  ARGON2_PARALLELISM: z.coerce.number().int().min(1).max(4).default(1),
  MFA_ENCRYPTION_KEY: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/, "MFA_ENCRYPTION_KEY must be 64 hex chars (32 bytes)")
    .default(DEFAULT_MFA_KEY),
  CREDIT_ROLLOVER_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  RAZORPAY_KEY_ID: z.string().optional().default(""),
  RAZORPAY_KEY_SECRET: z.string().optional().default(""),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(""),
  LOW_CREDITS_THRESHOLD: z.coerce.number().int().min(0).max(10000).default(10),
  GLOBAL_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).max(3600).default(60),
  GLOBAL_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10000).default(120),
  ADMIN_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).max(3600).default(60),
  ADMIN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(5000).default(60),
  ADMIN_MUTATION_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).max(3600).default(900),
  ADMIN_MUTATION_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(30),
  BLOCK_DISPOSABLE_EMAILS: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  EXTRA_DISPOSABLE_EMAIL_DOMAINS: z.string().optional().default(""),
  SENTRY_DSN: z.string().optional().default(""),
  SENTRY_RELEASE: z.string().optional().default(""),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.05),
  E2E_TEST_MODE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  RATE_LIMIT_KEY_PREFIX: z
    .string()
    .max(64)
    .regex(/^[a-zA-Z0-9:_-]*$/, "RATE_LIMIT_KEY_PREFIX may only contain alphanumeric, :, _, or -")
    .optional()
    .default("")
});

export type ApiEnv = z.infer<typeof apiEnvSchema> & {
  TRUST_PROXY_PARSED: TrustProxySetting;
};

export function loadApiEnv(raw: NodeJS.ProcessEnv = process.env): ApiEnv {
  const parsed = apiEnvSchema.parse(raw);
  const trustProxyParsed = parseTrustProxy(parsed.TRUST_PROXY);

  if (parsed.E2E_TEST_MODE && parsed.NODE_ENV !== "test") {
    throw new Error('E2E_TEST_MODE is only permitted when NODE_ENV is "test".');
  }

  if (parsed.COOKIE_SAME_SITE === "none" && !parsed.COOKIE_SECURE) {
    throw new Error('COOKIE_SECURE must be "true" when COOKIE_SAME_SITE is "none".');
  }

  assertSafeMongoUriForEnvironment(parsed.MONGODB_URI, parsed.NODE_ENV);
  assertSafeRedisUrlForEnvironment(
    parsed.REDIS_URL,
    parsed.NODE_ENV,
    parsed.REDIS_DEPLOYMENT_MODE
  );

  if (parsed.NODE_ENV === "production") {
    if (/^(?:e2e|test)/i.test(parsed.RATE_LIMIT_KEY_PREFIX.trim())) {
      throw new Error(
        'RATE_LIMIT_KEY_PREFIX must not use an "e2e" or "test" namespace in production.'
      );
    }
    if (parsed.MFA_ENCRYPTION_KEY === DEFAULT_MFA_KEY) {
      throw new Error("MFA_ENCRYPTION_KEY must be overridden with a unique secret in production.");
    }

    if (!parsed.COOKIE_SECURE) {
      throw new Error('COOKIE_SECURE must be "true" in production.');
    }

    const webUrl = new URL(parsed.WEB_BASE_URL);
    if (webUrl.protocol !== "https:" || isLocalHostname(webUrl.hostname)) {
      throw new Error("WEB_BASE_URL must use https:// with a non-localhost hostname in production.");
    }

    const origins = parsed.ALLOWED_ORIGINS.split(",")
      .map((o) => o.trim())
      .filter(Boolean);
    if (origins.length === 0) {
      throw new Error("ALLOWED_ORIGINS must contain at least one https:// origin in production.");
    }
    for (const origin of origins) {
      if (origin === "*") {
        throw new Error('ALLOWED_ORIGINS must not contain wildcard "*" in production.');
      }
      let originUrl: URL;
      try {
        originUrl = new URL(origin);
      } catch {
        throw new Error(`ALLOWED_ORIGINS contains invalid URL "${origin}".`);
      }
      if (originUrl.protocol !== "https:" || isLocalHostname(originUrl.hostname)) {
        throw new Error(
          `ALLOWED_ORIGINS entry "${origin}" must use https:// and a non-localhost hostname in production.`
        );
      }
    }
  }

  return {
    ...parsed,
    TRUST_PROXY_PARSED: trustProxyParsed
  };
}
