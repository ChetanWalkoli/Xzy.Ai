import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import * as OTPAuth from "otpauth";
import {
  PlanModel,
  SessionModel,
  UserModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import { API_ROUTES } from "@xzy/api-contracts";
import { createApp } from "../app.js";
import { loadApiEnv, parseTrustProxy } from "../config/env.js";
import {
  createMemoryRateLimitStore,
  createRedisRateLimitStore
} from "../middleware/rate-limit.js";
import { decryptSecret, hashPassword } from "../utils/crypto.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_phase9_sec_test?replicaSet=rs0";
const TEST_MFA_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const VALID_PROD_MFA_KEY = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

function extractCookies(setCookieHeader: string[] | string | undefined): Record<string, string> {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  const map: Record<string, string> = {};
  for (const item of list) {
    const [pair] = item.split(";");
    if (!pair) continue;
    const eqIdx = pair.indexOf("=");
    if (eqIdx === -1) continue;
    map[pair.slice(0, eqIdx).trim()] = decodeURIComponent(pair.slice(eqIdx + 1).trim());
  }
  return map;
}

function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("; ");
}

describe("Phase 9 Stage C: Security Hardening (SEC-02, SEC-03, SEC-04, SEC-10)", () => {
  beforeAll(async () => {
    await connectDatabase(TEST_MONGO_URI);
  });

  afterAll(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PlanModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PlanModel.deleteMany({})
    ]);
  });

  describe("SEC-02 & SEC-10: Trusted proxy parsing & production environment validation", () => {
    it("parses valid TRUST_PROXY values and rejects unsafe wildcards or booleans", () => {
      expect(parseTrustProxy("false")).toBe(false);
      expect(parseTrustProxy("0")).toBe(false);
      expect(parseTrustProxy("1")).toBe(1);
      expect(parseTrustProxy("2")).toBe(2);
      expect(parseTrustProxy("loopback")).toBe("loopback");
      expect(parseTrustProxy("10.0.0.1, 10.0.0.0/8")).toEqual(["10.0.0.1", "10.0.0.0/8"]);

      expect(() => parseTrustProxy("true")).toThrow(/cannot be "true"/i);
      expect(() => parseTrustProxy("*")).toThrow(/cannot be "true" or "\*"/i);
      expect(() => parseTrustProxy("99")).toThrow(/between 1 and 10/i);
      expect(() => parseTrustProxy("not-an-ip")).toThrow(/Invalid TRUST_PROXY/i);
    });

    it("enforces strict HTTPS, COOKIE_SECURE, and secret rules in production without leaking secrets", () => {
      const validProdEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        WEB_BASE_URL: "https://xzy.ai",
        ALLOWED_ORIGINS: "https://xzy.ai,https://app.xzy.ai",
        TRUST_PROXY: "1",
        MONGODB_URI: "mongodb+srv://prod.cluster.mongodb.net/xzy_prod?retryWrites=true",
        REDIS_URL: "rediss://default:prod_redis_pw@redis.internal:6380",
        COOKIE_SECURE: "true",
        COOKIE_SAME_SITE: "lax",
        MFA_ENCRYPTION_KEY: VALID_PROD_MFA_KEY
      };

      const loaded = loadApiEnv(validProdEnv);
      expect(loaded.COOKIE_SECURE).toBe(true);
      expect(loaded.TRUST_PROXY_PARSED).toBe(1);

      expect(() => loadApiEnv({ ...validProdEnv, COOKIE_SECURE: "false" })).toThrow(
        /COOKIE_SECURE must be "true"/
      );
      expect(() => loadApiEnv({ ...validProdEnv, WEB_BASE_URL: "http://xzy.ai" })).toThrow(
        /https:\/\//
      );
      expect(() => loadApiEnv({ ...validProdEnv, ALLOWED_ORIGINS: "*" })).toThrow(/wildcard/i);
      expect(() => loadApiEnv({ ...validProdEnv, ALLOWED_ORIGINS: "http://xzy.ai" })).toThrow(
        /https:\/\//
      );
      expect(() =>
        loadApiEnv({ ...validProdEnv, MONGODB_URI: "mongodb://127.0.0.1:27018/xzy_prod" })
      ).toThrow(/MONGODB_URI must not point to localhost/);
      expect(() =>
        loadApiEnv({ ...validProdEnv, MONGODB_URI: "mongodb+srv://prod.cluster.mongodb.net/" })
      ).toThrow(/explicit production database name/i);
      expect(() =>
        loadApiEnv({
          ...validProdEnv,
          MONGODB_URI: "mongodb+srv://prod.cluster.mongodb.net/xzy_ai"
        })
      ).toThrow(/not permitted when NODE_ENV is "production"/i);
      expect(() =>
        loadApiEnv({
          ...validProdEnv,
          MONGODB_URI: "mongodb+srv://prod.cluster.mongodb.net/xzy_prod?tls=false"
        })
      ).toThrow(/must not disable TLS/i);
      expect(() =>
        loadApiEnv({
          NODE_ENV: "test",
          MONGODB_URI: "mongodb+srv://prod.cluster.mongodb.net/xzy_prod"
        })
      ).toThrow(/Atlas and production\/staging databases are blocked/i);
      expect(() =>
        loadApiEnv({
          NODE_ENV: "development",
          MONGODB_URI: "mongodb+srv://prod.cluster.mongodb.net/xzy_prod"
        })
      ).toThrow(/cannot point to MongoDB Atlas/i);
      expect(() =>
        loadApiEnv({ ...validProdEnv, REDIS_URL: "redis://localhost:6380" })
      ).toThrow(/REDIS_URL must not point to localhost/);
      expect(() =>
        loadApiEnv({ ...validProdEnv, REDIS_URL: "redis://default:pw@redis.internal:6380" })
      ).toThrow(/must use TLS/i);
      expect(() =>
        loadApiEnv({ ...validProdEnv, REDIS_URL: "rediss://redis.internal:6380" })
      ).toThrow(/authentication credentials/i);
      expect(() =>
        loadApiEnv({
          NODE_ENV: "test",
          REDIS_URL: "rediss://default:pw@redis.internal:6380"
        })
      ).toThrow(/local isolated Redis instance/i);

      const privateDockerLoaded = loadApiEnv({
        ...validProdEnv,
        REDIS_DEPLOYMENT_MODE: "private_docker",
        REDIS_URL: "redis://:strong_private_secret@redis:6379"
      });
      expect(privateDockerLoaded.REDIS_DEPLOYMENT_MODE).toBe("private_docker");

      expect(() =>
        loadApiEnv({
          ...validProdEnv,
          REDIS_DEPLOYMENT_MODE: "private_docker",
          REDIS_URL: "redis://default:pw@public-redis.example.com:6379"
        })
      ).toThrow(/private Docker service name or RFC1918 IP/i);

      // Ensure secret values are never printed in validation errors
      try {
        loadApiEnv({ ...validProdEnv, MFA_ENCRYPTION_KEY: TEST_MFA_KEY });
        expect.fail("Expected default MFA key to fail in production");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        expect(msg).toContain("MFA_ENCRYPTION_KEY");
        expect(msg).not.toContain(TEST_MFA_KEY);
      }

      // Local development defaults remain valid
      const devLoaded = loadApiEnv({ NODE_ENV: "development" });
      expect(devLoaded.COOKIE_SECURE).toBe(false);
      expect(devLoaded.TRUST_PROXY_PARSED).toBe(false);
    });
  });

  describe("SEC-02 & SEC-03: Trusted vs untrusted proxy & global/admin rate limiting", () => {
    it("ignores spoofed X-Forwarded-For when trustProxy=false, honors it when trustProxy=1, and exempts health/webhooks", async () => {
      // Untrusted proxy: different X-Forwarded-For values share the same rate-limit bucket
      const untrustedApp = createApp({
        environment: "test",
        webBaseUrl: "http://localhost:5173",
        allowedOrigins: ["http://localhost:5173"],
        sessionTtlHours: 24,
        argon2: { memoryCost: 16384, timeCost: 2, parallelism: 1 },
        mfaEncryptionKey: TEST_MFA_KEY,
        cookieConfig: { domain: "", secure: false, sameSite: "lax" },
        rateLimitStore: createMemoryRateLimitStore(),
        trustProxy: false,
        globalRateLimit: { windowSeconds: 60, maxRequests: 2 },
        enqueueEmail: async () => {},
        healthDeps: { checkDb: async () => true, checkRedis: async () => true }
      });

      const r1 = await request(untrustedApp)
        .get(API_ROUTES.plans.list)
        .set("X-Forwarded-For", "198.51.100.1");
      const r2 = await request(untrustedApp)
        .get(API_ROUTES.plans.list)
        .set("X-Forwarded-For", "198.51.100.2");
      const r3 = await request(untrustedApp)
        .get(API_ROUTES.plans.list)
        .set("X-Forwarded-For", "198.51.100.3");
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(429);
      expect(r3.body.error.code).toBe("RATE_LIMITED");
      expect(r3.headers["retry-after"]).toBe("60");

      // Health and Razorpay webhook remain exempt from global IP rate limit
      const healthRes = await request(untrustedApp).get(API_ROUTES.health);
      expect(healthRes.status).toBe(200);
      const webhookRes = await request(untrustedApp)
        .post(API_ROUTES.payments.webhook)
        .set("Content-Type", "application/json")
        .send("{}");
      expect(webhookRes.status).not.toBe(429);

      // Trusted proxy (1 hop): distinct X-Forwarded-For IPs get independent buckets
      const trustedApp = createApp({
        environment: "test",
        webBaseUrl: "http://localhost:5173",
        allowedOrigins: ["http://localhost:5173"],
        sessionTtlHours: 24,
        argon2: { memoryCost: 16384, timeCost: 2, parallelism: 1 },
        mfaEncryptionKey: TEST_MFA_KEY,
        cookieConfig: { domain: "", secure: false, sameSite: "lax" },
        rateLimitStore: createMemoryRateLimitStore(),
        trustProxy: 1,
        globalRateLimit: { windowSeconds: 60, maxRequests: 2 },
        enqueueEmail: async () => {},
        healthDeps: { checkDb: async () => true, checkRedis: async () => true }
      });

      const burstA = await Promise.all([
        request(trustedApp).get(API_ROUTES.plans.list).set("X-Forwarded-For", "203.0.113.10"),
        request(trustedApp).get(API_ROUTES.plans.list).set("X-Forwarded-For", "203.0.113.10"),
        request(trustedApp).get(API_ROUTES.plans.list).set("X-Forwarded-For", "203.0.113.10")
      ]);
      expect(burstA.filter((r) => r.status === 200)).toHaveLength(2);
      expect(burstA.filter((r) => r.status === 429)).toHaveLength(1);

      const otherClient = await request(trustedApp)
        .get(API_ROUTES.plans.list)
        .set("X-Forwarded-For", "203.0.113.20");
      expect(otherClient.status).toBe(200);
    });

    it("enforces stricter admin read and mutation rate limits", async () => {
      const app = createApp({
        environment: "test",
        webBaseUrl: "http://localhost:5173",
        allowedOrigins: ["http://localhost:5173"],
        sessionTtlHours: 24,
        argon2: { memoryCost: 16384, timeCost: 2, parallelism: 1 },
        mfaEncryptionKey: TEST_MFA_KEY,
        cookieConfig: { domain: "", secure: false, sameSite: "lax" },
        rateLimitStore: createMemoryRateLimitStore(),
        globalRateLimit: { windowSeconds: 60, maxRequests: 100 },
        adminRateLimit: {
          readWindowSeconds: 60,
          readMaxRequests: 2,
          mutationWindowSeconds: 60,
          mutationMaxRequests: 1
        },
        enqueueEmail: async () => {},
        healthDeps: { checkDb: async () => true, checkRedis: async () => true }
      });

      const passwordHash = await hashPassword("AdminPass12345!", {
        memoryCost: 16384,
        timeCost: 2,
        parallelism: 1
      });
      await UserModel.create({
        name: "Admin RL",
        email: "admin.rl@example.com",
        emailNormalized: "admin.rl@example.com",
        passwordHash,
        role: "admin",
        status: "active",
        emailVerifiedAt: new Date(),
        acceptedTermsAt: new Date()
      });

      const login = await request(app).post(API_ROUTES.auth.login).send({
        email: "admin.rl@example.com",
        password: "AdminPass12345!"
      });
      const preMfa = extractCookies(login.headers["set-cookie"]);
      await request(app)
        .post(API_ROUTES.auth.mfaEnroll)
        .set("Cookie", cookieHeader(preMfa))
        .set("X-CSRF-Token", preMfa.xzy_csrf!);

      const adminDoc = await UserModel.findOne({ emailNormalized: "admin.rl@example.com" }).select(
        "+mfa.secretEncrypted"
      );
      const base32 = decryptSecret(adminDoc!.mfa.secretEncrypted!, TEST_MFA_KEY);
      const totp = new OTPAuth.TOTP({
        issuer: "xzy.ai",
        label: "admin.rl@example.com",
        algorithm: "SHA1",
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(base32)
      });
      const mfa = await request(app)
        .post(API_ROUTES.auth.mfaVerifyEnrollment)
        .set("Cookie", cookieHeader(preMfa))
        .set("X-CSRF-Token", preMfa.xzy_csrf!)
        .send({ code: totp.generate() });
      const adminCookies = extractCookies(mfa.headers["set-cookie"]);

      const p1 = await request(app)
        .get(API_ROUTES.admin.ping)
        .set("Cookie", cookieHeader(adminCookies));
      const p2 = await request(app)
        .get(API_ROUTES.admin.ping)
        .set("Cookie", cookieHeader(adminCookies));
      const p3 = await request(app)
        .get(API_ROUTES.admin.ping)
        .set("Cookie", cookieHeader(adminCookies));

      expect(p1.status).toBe(200);
      expect(p2.status).toBe(200);
      expect(p3.status).toBe(429);
      expect(p3.body.error.code).toBe("RATE_LIMITED");
    });
  });

  describe("SEC-04: Disposable email blocking on registration", () => {
    it("blocks disposable domains and subdomains while permitting normal domains", async () => {
      const app = createApp({
        environment: "test",
        webBaseUrl: "http://localhost:5173",
        allowedOrigins: ["http://localhost:5173"],
        sessionTtlHours: 24,
        argon2: { memoryCost: 16384, timeCost: 2, parallelism: 1 },
        mfaEncryptionKey: TEST_MFA_KEY,
        cookieConfig: { domain: "", secure: false, sameSite: "lax" },
        rateLimitStore: createMemoryRateLimitStore(),
        enqueueEmail: async () => {},
        healthDeps: { checkDb: async () => true, checkRedis: async () => true }
      });

      const blocked1 = await request(app).post(API_ROUTES.auth.register).send({
        name: "Throwaway",
        email: "USER@Mailinator.COM",
        password: "UserPass12345!",
        confirmPassword: "UserPass12345!",
        acceptTerms: true
      });
      expect(blocked1.status).toBe(400);
      expect(blocked1.body.error.code).toBe("DISPOSABLE_EMAIL_NOT_ALLOWED");

      const blockedSub = await request(app).post(API_ROUTES.auth.register).send({
        name: "Throwaway Sub",
        email: "user@sub.yopmail.com",
        password: "UserPass12345!",
        confirmPassword: "UserPass12345!",
        acceptTerms: true
      });
      expect(blockedSub.status).toBe(400);
      expect(blockedSub.body.error.code).toBe("DISPOSABLE_EMAIL_NOT_ALLOWED");

      const allowed = await request(app).post(API_ROUTES.auth.register).send({
        name: "Legit User",
        email: "alice@example.edu",
        password: "UserPass12345!",
        confirmPassword: "UserPass12345!",
        acceptTerms: true
      });
      expect(allowed.status).toBe(201);
    });
  });

  describe("Stage F.1 Defect 1: E2E test-only rate-limit isolation & production guardrails", () => {
    it("preserves 120 req/min production defaults and rejects E2E_TEST_MODE outside NODE_ENV=test", () => {
      const prodEnv = loadApiEnv({
        NODE_ENV: "production",
        MFA_ENCRYPTION_KEY: VALID_PROD_MFA_KEY,
        COOKIE_SECURE: "true",
        WEB_BASE_URL: "https://xzy.ai",
        ALLOWED_ORIGINS: "https://xzy.ai",
        MONGODB_URI: "mongodb+srv://cluster.example.net/xzy_prod",
        REDIS_URL: "rediss://default:prod_redis_pw@redis.example.net:6379"
      });
      expect(prodEnv.GLOBAL_RATE_LIMIT_MAX).toBe(120);
      expect(prodEnv.GLOBAL_RATE_LIMIT_WINDOW_SECONDS).toBe(60);
      expect(prodEnv.E2E_TEST_MODE).toBe(false);

      expect(() =>
        loadApiEnv({
          NODE_ENV: "production",
          E2E_TEST_MODE: "true",
          MFA_ENCRYPTION_KEY: VALID_PROD_MFA_KEY,
          COOKIE_SECURE: "true",
          WEB_BASE_URL: "https://xzy.ai",
          ALLOWED_ORIGINS: "https://xzy.ai",
          MONGODB_URI: "mongodb+srv://cluster.example.net/xzy_prod",
          REDIS_URL: "rediss://default:prod_redis_pw@redis.example.net:6379"
        })
      ).toThrow(/E2E_TEST_MODE is only permitted when NODE_ENV is "test"/i);

      expect(() =>
        loadApiEnv({
          NODE_ENV: "development",
          E2E_TEST_MODE: "true"
        })
      ).toThrow(/E2E_TEST_MODE is only permitted when NODE_ENV is "test"/i);

      expect(() =>
        loadApiEnv({
          NODE_ENV: "production",
          RATE_LIMIT_KEY_PREFIX: "e2e:leak",
          MFA_ENCRYPTION_KEY: VALID_PROD_MFA_KEY,
          COOKIE_SECURE: "true",
          WEB_BASE_URL: "https://xzy.ai",
          ALLOWED_ORIGINS: "https://xzy.ai",
          MONGODB_URI: "mongodb+srv://cluster.example.net/xzy_prod",
          REDIS_URL: "rediss://default:prod_redis_pw@redis.example.net:6379"
        })
      ).toThrow(/RATE_LIMIT_KEY_PREFIX must not use an "e2e" or "test" namespace in production/i);

      const testEnv = loadApiEnv({
        NODE_ENV: "test",
        E2E_TEST_MODE: "true",
        RATE_LIMIT_KEY_PREFIX: "e2e:run-123"
      });
      expect(testEnv.E2E_TEST_MODE).toBe(true);
      expect(testEnv.RATE_LIMIT_KEY_PREFIX).toBe("e2e:run-123");
    });

    it("namespaces E2E Redis rate-limit keys separately from default keys and still enforces 429", async () => {
      const backing = new Map<string, number>();
      const fakeRedis = {
        async incr(key: string): Promise<number> {
          const next = (backing.get(key) ?? 0) + 1;
          backing.set(key, next);
          return next;
        },
        async expire(): Promise<number> {
          return 1;
        },
        async ttl(): Promise<number> {
          return 60;
        }
      };

      const prodStore = createRedisRateLimitStore(fakeRedis);
      const e2eStore = createRedisRateLimitStore(fakeRedis, "e2e:run-99");

      expect(await prodStore.increment("rl:global:::1", 60)).toBe(1);
      expect(await e2eStore.increment("rl:global:::1", 60)).toBe(1);
      expect(await e2eStore.increment("rl:global:::1", 60)).toBe(2);

      expect(backing.get("rl:global:::1")).toBe(1);
      expect(backing.get("e2e:run-99:rl:global:::1")).toBe(2);

      const app = createApp({
        environment: "test",
        webBaseUrl: "http://localhost:5173",
        allowedOrigins: ["http://localhost:5173"],
        sessionTtlHours: 24,
        argon2: { memoryCost: 16384, timeCost: 2, parallelism: 1 },
        mfaEncryptionKey: TEST_MFA_KEY,
        cookieConfig: { domain: "", secure: false, sameSite: "lax" },
        rateLimitStore: e2eStore,
        globalRateLimit: { windowSeconds: 60, maxRequests: 2 },
        enqueueEmail: async () => {},
        healthDeps: { checkDb: async () => true, checkRedis: async () => true }
      });

      const r1 = await request(app).get(API_ROUTES.plans.list);
      const r2 = await request(app).get(API_ROUTES.plans.list);
      const r3 = await request(app).get(API_ROUTES.plans.list);
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(429);
      expect(r3.body.error.code).toBe("RATE_LIMITED");
    });
  });
});
