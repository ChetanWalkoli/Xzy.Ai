import { describe, expect, it } from "vitest";
import { loadWorkerEnv } from "../config/env.js";

const VALID_PROD_WORKER_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: "production",
  MONGODB_URI: "mongodb+srv://prod.cluster.mongodb.net/xzy_prod?retryWrites=true",
  REDIS_URL: "rediss://default:prod_redis_pw@redis.internal:6380",
  SMTP_HOST: "smtp.resend.com",
  SMTP_PORT: "465",
  SMTP_SECURE: "true",
  SMTP_USER: "resend",
  SMTP_PASS: "re_secret_test_value",
  SMTP_FROM: "no-reply@xzy.ai",
  GEMINI_API_KEY: "gemini_prod_test_key"
};

describe("CODE-03: Worker production environment validation", () => {
  it("preserves local development and test defaults", () => {
    const devEnv = loadWorkerEnv({ NODE_ENV: "development" });
    expect(devEnv.MONGODB_URI).toContain("127.0.0.1");
    expect(devEnv.REDIS_URL).toContain("127.0.0.1");
    expect(devEnv.SMTP_HOST).toBe("127.0.0.1");
    expect(devEnv.SMTP_PORT).toBe(1025);
    expect(devEnv.SMTP_SECURE).toBe(false);

    const testEnv = loadWorkerEnv({ NODE_ENV: "test" });
    expect(testEnv.NODE_ENV).toBe("test");
    expect(testEnv.GEMINI_API_KEY).toBe("");
  });

  it("accepts a complete non-local production worker configuration", () => {
    const loaded = loadWorkerEnv(VALID_PROD_WORKER_ENV);
    expect(loaded.NODE_ENV).toBe("production");
    expect(loaded.SMTP_HOST).toBe("smtp.resend.com");
    expect(loaded.SMTP_PORT).toBe(465);
    expect(loaded.SMTP_SECURE).toBe(true);
  });

  it("rejects missing GEMINI_API_KEY in production", () => {
    expect(() =>
      loadWorkerEnv({ ...VALID_PROD_WORKER_ENV, GEMINI_API_KEY: "   " })
    ).toThrow(/GEMINI_API_KEY is required in production/i);
  });

  it("rejects localhost and loopback MONGODB_URI in production", () => {
    expect(() =>
      loadWorkerEnv({
        ...VALID_PROD_WORKER_ENV,
        MONGODB_URI: "mongodb://127.0.0.1:27018/xzy_ai?replicaSet=rs0"
      })
    ).toThrow(/MONGODB_URI must not point to localhost/i);

    expect(() =>
      loadWorkerEnv({
        ...VALID_PROD_WORKER_ENV,
        MONGODB_URI: "mongodb://localhost:27017/xzy_ai"
      })
    ).toThrow(/MONGODB_URI must not point to localhost/i);

    expect(() =>
      loadWorkerEnv({
        ...VALID_PROD_WORKER_ENV,
        MONGODB_URI: "mongodb://[::1]:27017/xzy_prod"
      })
    ).toThrow(/MONGODB_URI must not point to localhost/i);

    expect(() =>
      loadWorkerEnv({
        ...VALID_PROD_WORKER_ENV,
        MONGODB_URI: "mongodb+srv://prod.cluster.mongodb.net/"
      })
    ).toThrow(/explicit production database name/i);

    expect(() =>
      loadWorkerEnv({
        ...VALID_PROD_WORKER_ENV,
        MONGODB_URI: "mongodb+srv://prod.cluster.mongodb.net/xzy_prod?tls=false"
      })
    ).toThrow(/must not disable TLS/i);

    expect(() =>
      loadWorkerEnv({
        NODE_ENV: "test",
        MONGODB_URI: "mongodb+srv://prod.cluster.mongodb.net/xzy_prod"
      })
    ).toThrow(/Atlas and production\/staging databases are blocked/i);

    expect(() =>
      loadWorkerEnv({
        NODE_ENV: "development",
        MONGODB_URI: "mongodb+srv://prod.cluster.mongodb.net/xzy_prod"
      })
    ).toThrow(/cannot point to MongoDB Atlas/i);
  });

  it("rejects localhost and loopback REDIS_URL in production", () => {
    expect(() =>
      loadWorkerEnv({
        ...VALID_PROD_WORKER_ENV,
        REDIS_URL: "redis://127.0.0.1:6380"
      })
    ).toThrow(/REDIS_URL must not point to localhost/i);

    expect(() =>
      loadWorkerEnv({
        ...VALID_PROD_WORKER_ENV,
        REDIS_URL: "redis://localhost:6379"
      })
    ).toThrow(/REDIS_URL must not point to localhost/i);

    expect(() =>
      loadWorkerEnv({
        ...VALID_PROD_WORKER_ENV,
        REDIS_URL: "redis://[::1]:6379"
      })
    ).toThrow(/REDIS_URL must not point to localhost/i);

    expect(() =>
      loadWorkerEnv({
        ...VALID_PROD_WORKER_ENV,
        REDIS_URL: "redis://default:pw@redis.internal:6380"
      })
    ).toThrow(/must use TLS/i);

    expect(() =>
      loadWorkerEnv({
        ...VALID_PROD_WORKER_ENV,
        REDIS_URL: "rediss://redis.internal:6380"
      })
    ).toThrow(/authentication credentials/i);

    expect(() =>
      loadWorkerEnv({
        NODE_ENV: "test",
        REDIS_URL: "rediss://default:pw@redis.internal:6380"
      })
    ).toThrow(/local isolated Redis instance/i);
  });

  it("rejects local Mailpit defaults and insecure/unauthenticated SMTP in production without leaking secrets", () => {
    expect(() =>
      loadWorkerEnv({ ...VALID_PROD_WORKER_ENV, SMTP_HOST: "127.0.0.1" })
    ).toThrow(/SMTP_HOST must not point to localhost/i);

    expect(() =>
      loadWorkerEnv({ ...VALID_PROD_WORKER_ENV, SMTP_HOST: "localhost" })
    ).toThrow(/SMTP_HOST must not point to localhost/i);

    expect(() =>
      loadWorkerEnv({ ...VALID_PROD_WORKER_ENV, SMTP_HOST: "mailpit" })
    ).toThrow(/SMTP_HOST must not point to localhost/i);

    expect(() =>
      loadWorkerEnv({ ...VALID_PROD_WORKER_ENV, SMTP_PORT: "1025" })
    ).toThrow(/SMTP_PORT must not use the local Mailpit port/i);

    expect(() =>
      loadWorkerEnv({ ...VALID_PROD_WORKER_ENV, SMTP_SECURE: "false" })
    ).toThrow(/SMTP_SECURE must be "true" in production/i);

    try {
      loadWorkerEnv({ ...VALID_PROD_WORKER_ENV, SMTP_USER: "", SMTP_PASS: "top_secret_pw" });
      expect.fail("Expected missing SMTP_USER to throw in production");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).toMatch(/SMTP_USER and SMTP_PASS are required/i);
      expect(msg).not.toContain("top_secret_pw");
    }
  });

  it("permits private_docker Redis only for single-label Docker service or RFC1918 IP with auth", () => {
    const loaded = loadWorkerEnv({
      ...VALID_PROD_WORKER_ENV,
      REDIS_DEPLOYMENT_MODE: "private_docker",
      REDIS_URL: "redis://:strong_private_secret@redis:6379"
    });
    expect(loaded.REDIS_DEPLOYMENT_MODE).toBe("private_docker");

    expect(() =>
      loadWorkerEnv({
        ...VALID_PROD_WORKER_ENV,
        REDIS_DEPLOYMENT_MODE: "private_docker",
        REDIS_URL: "redis://default:pw@sail-train.db.redis.io:15572"
      })
    ).toThrow(/private Docker service name or RFC1918 IP/i);
  });
});
