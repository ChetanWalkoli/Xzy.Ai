import { describe, expect, it } from "vitest";
import request from "supertest";
import { API_ROUTES } from "@xzy/api-contracts";
import { createApp } from "../app.js";
import { createMemoryRateLimitStore } from "../middleware/rate-limit.js";

function createTestApp(dbUp: boolean, redisUp: boolean) {
  return createApp({
    environment: "test",
    webBaseUrl: "http://localhost:5173",
    allowedOrigins: ["http://localhost:5173"],
    sessionTtlHours: 24,
    cookieConfig: { domain: "", secure: false, sameSite: "lax" },
    argon2: { memoryCost: 16384, timeCost: 2, parallelism: 1 },
    mfaEncryptionKey: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    rateLimitStore: createMemoryRateLimitStore(),
    enqueueEmail: async () => {},
    healthDeps: {
      checkDb: async () => dbUp,
      checkRedis: async () => redisUp
    }
  });
}

describe("GET /api/v1/health", () => {
  it("returns 200 when database and redis are up", async () => {
    const app = createTestApp(true, true);
    const response = await request(app).get(API_ROUTES.health);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.status).toBe("ok");
    expect(response.body.data.dependencies).toEqual({ db: "up", redis: "up" });
  });

  it("returns 503 when a dependency is down", async () => {
    const app = createTestApp(true, false);
    const response = await request(app).get(API_ROUTES.health);

    expect(response.status).toBe(503);
    expect(response.body.data.status).toBe("degraded");
    expect(response.body.data.dependencies).toEqual({ db: "up", redis: "down" });
  });
});
