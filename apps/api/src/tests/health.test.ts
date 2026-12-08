import { describe, expect, it } from "vitest";
import request from "supertest";
import { API_ROUTES } from "@xzy/api-contracts";
import { createApp } from "../app.js";

describe("GET /api/v1/health", () => {
  it("returns 200 when database and redis are up", async () => {
    const app = createApp({
      environment: "test",
      allowedOrigins: ["http://localhost:5173"],
      healthDeps: {
        checkDb: async () => true,
        checkRedis: async () => true
      }
    });

    const response = await request(app).get(API_ROUTES.health);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.status).toBe("ok");
    expect(response.body.data.dependencies).toEqual({ db: "up", redis: "up" });
  });

  it("returns 503 when a dependency is down", async () => {
    const app = createApp({
      environment: "test",
      allowedOrigins: ["http://localhost:5173"],
      healthDeps: {
        checkDb: async () => true,
        checkRedis: async () => false
      }
    });

    const response = await request(app).get(API_ROUTES.health);

    expect(response.status).toBe(503);
    expect(response.body.data.status).toBe("degraded");
    expect(response.body.data.dependencies).toEqual({ db: "up", redis: "down" });
  });
});
