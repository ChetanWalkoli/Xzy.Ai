import { describe, expect, it } from "vitest";
import { QUEUE_NAMES } from "@xzy/queues";
import { loadWorkerEnv } from "../config/env.js";

describe("worker bootstrap configuration", () => {
  it("loads default environment configuration", () => {
    const env = loadWorkerEnv({});
    expect(env.NODE_ENV).toBe("development");
    expect(env.MONGODB_URI).toContain("replicaSet=rs0");
  });

  it("exposes expected BullMQ queue names", () => {
    expect(QUEUE_NAMES).toEqual({
      humanizerJobs: "humanizer-jobs",
      emailJobs: "email-jobs",
      maintenanceJobs: "maintenance-jobs"
    });
  });
});
