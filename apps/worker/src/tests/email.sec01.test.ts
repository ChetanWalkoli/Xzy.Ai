import { describe, expect, it, vi } from "vitest";
import type { Job, Queue } from "bullmq";
import type { EmailService } from "@xzy/integrations";
import {
  enqueueEmailJob,
  sanitizeEmailJobPayload,
  sanitizeSensitiveText,
  type EmailJobPayload
} from "@xzy/queues";
import { createEmailJobProcessor } from "../processors/email.processor.js";

describe("SEC-01: Redis email-job sensitive data hygiene", () => {
  it("configures immediate removal for completed and failed sensitive auth email jobs", async () => {
    const add = vi.fn().mockResolvedValue({ id: "verify-1" });
    const fakeQueue = { add } as unknown as Queue<EmailJobPayload>;

    await enqueueEmailJob(fakeQueue, {
      type: "verification",
      to: "user@example.com",
      recipientName: "Alice",
      actionUrl: "https://xzy.ai/verify-email?token=RAW_SECRET_TOKEN_123",
      idempotencyKey: "verify-1"
    });

    expect(add).toHaveBeenCalledWith(
      "verification",
      expect.objectContaining({ type: "verification" }),
      expect.objectContaining({
        jobId: "verify-1",
        removeOnComplete: true,
        removeOnFail: true
      })
    );

    await enqueueEmailJob(fakeQueue, {
      type: "password_reset",
      to: "user@example.com",
      recipientName: "Alice",
      actionUrl: "https://xzy.ai/reset-password?token=RAW_RESET_TOKEN_999",
      idempotencyKey: "reset-1"
    });

    expect(add).toHaveBeenLastCalledWith(
      "password_reset",
      expect.objectContaining({ type: "password_reset" }),
      expect.objectContaining({
        jobId: "reset-1",
        removeOnComplete: true,
        removeOnFail: true
      })
    );
  });

  it("scrubs actionUrl and PII from job data on successful delivery", async () => {
    const emailService: EmailService = {
      send: vi.fn().mockResolvedValue({ messageId: "msg-ok" })
    };
    const processor = createEmailJobProcessor(emailService);

    let storedData: EmailJobPayload = {
      type: "verification",
      to: "alice@example.com",
      recipientName: "Alice",
      actionUrl: "https://xzy.ai/verify-email?token=RAW_VERIFY_SECRET",
      idempotencyKey: "verify-ok"
    };

    const job = {
      id: "verify-ok",
      data: storedData,
      attemptsMade: 0,
      opts: { attempts: 3 },
      updateData: vi.fn(async (next: EmailJobPayload) => {
        storedData = next;
      })
    } as unknown as Job<EmailJobPayload>;

    await processor(job);

    expect(emailService.send).toHaveBeenCalledTimes(1);
    expect(job.updateData).toHaveBeenCalledTimes(1);
    expect(storedData.actionUrl).toBeUndefined();
    expect(JSON.stringify(storedData)).not.toContain("RAW_VERIFY_SECRET");
    expect(JSON.stringify(storedData)).not.toContain("alice@example.com");
  });

  it("preserves actionUrl during retries, scrubs on final failure, and redacts thrown errors", async () => {
    const emailService: EmailService = {
      send: vi
        .fn()
        .mockRejectedValue(
          new Error(
            "SMTP rejected message containing https://xzy.ai/reset-password?token=TOP_SECRET_RESET"
          )
        )
    };
    const processor = createEmailJobProcessor(emailService);

    let storedData: EmailJobPayload = {
      type: "password_reset",
      to: "bob@example.com",
      recipientName: "Bob",
      actionUrl: "https://xzy.ai/reset-password?token=TOP_SECRET_RESET",
      idempotencyKey: "reset-fail"
    };

    // Attempt 1 of 3: actionUrl preserved for retry, but error message sanitized
    const retryJob = {
      id: "reset-fail",
      data: storedData,
      attemptsMade: 0,
      opts: { attempts: 3 },
      updateData: vi.fn(async (next: EmailJobPayload) => {
        storedData = next;
      })
    } as unknown as Job<EmailJobPayload>;

    await expect(processor(retryJob)).rejects.toThrow(/\[REDACTED_URL\]/);
    expect(retryJob.updateData).not.toHaveBeenCalled();
    expect(storedData.actionUrl).toBe("https://xzy.ai/reset-password?token=TOP_SECRET_RESET");

    // Attempt 3 of 3 (final failure): job data scrubbed AND error sanitized
    const finalJob = {
      id: "reset-fail",
      data: storedData,
      attemptsMade: 2,
      opts: { attempts: 3 },
      updateData: vi.fn(async (next: EmailJobPayload) => {
        storedData = next;
      })
    } as unknown as Job<EmailJobPayload>;

    await expect(processor(finalJob)).rejects.toThrow(/\[REDACTED_URL\]/);
    expect(finalJob.updateData).toHaveBeenCalledTimes(1);
    expect(storedData.actionUrl).toBeUndefined();
    expect(JSON.stringify(storedData)).not.toContain("TOP_SECRET_RESET");
    expect(JSON.stringify(storedData)).not.toContain("bob@example.com");
  });

  it("sanitizes query parameters and payloads deterministically", () => {
    expect(sanitizeSensitiveText("Failed at ?token=abc123&code=999")).toBe(
      "Failed at ?token=[REDACTED]&code=[REDACTED]"
    );
    const cleaned = sanitizeEmailJobPayload({
      type: "verification",
      to: "person@example.com",
      recipientName: "Person",
      actionUrl: "https://xzy.ai/verify-email?token=abc",
      idempotencyKey: "k1"
    });
    expect(cleaned.actionUrl).toBeUndefined();
    expect(cleaned.to).toBe("[REDACTED]");
  });
});
