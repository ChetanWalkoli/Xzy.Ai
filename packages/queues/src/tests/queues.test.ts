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
    expect(add).toHaveBeenCalledWith("verification", payload, {
      jobId: "verify-user-1",
      removeOnComplete: true,
      removeOnFail: true
    });
  });

  it("replaces colons in idempotencyKey so BullMQ v5 accepts notification email jobIds", async () => {
    const add = vi.fn().mockResolvedValue({ id: "notif-email-low-cr-u1-2026-12-12" });
    const fakeQueue = { add } as unknown as Queue<EmailJobPayload>;

    await enqueueEmailJob(fakeQueue, {
      type: "low_credits",
      to: "user@example.com",
      recipientName: "User",
      idempotencyKey: "notif-email-low-cr:u1:2026-12-12"
    });

    expect(add).toHaveBeenCalledWith(
      "low_credits",
      expect.any(Object),
      expect.objectContaining({
        jobId: "notif-email-low-cr-u1-2026-12-12",
        removeOnComplete: true
      })
    );
  });
});
