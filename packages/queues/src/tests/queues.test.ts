import { describe, expect, it, vi } from "vitest";
import type { Queue } from "bullmq";
import { enqueueEmailJob, type EmailJobPayload } from "../index.js";

describe("email queue enqueueing", () => {
  it("enqueues email job with idempotency jobId", async () => {
    const add = vi.fn().mockResolvedValue({ id: "verify-user-1" });
    const fakeQueue = { add } as unknown as Queue<EmailJobPayload>;

    const payload: EmailJobPayload = {
      type: "verification",
      to: "user@example.com",
      recipientName: "User",
      actionUrl: "http://localhost:5173/verify-email?token=tok123",
      idempotencyKey: "verify-user-1"
    };

    const jobId = await enqueueEmailJob(fakeQueue, payload);

    expect(jobId).toBe("verify-user-1");
    expect(add).toHaveBeenCalledWith("verification", payload, { jobId: "verify-user-1" });
  });
});
