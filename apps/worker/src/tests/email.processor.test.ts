import { describe, expect, it, vi } from "vitest";
import { UnrecoverableError, type Job } from "bullmq";
import type { EmailService } from "@xzy/integrations";
import type { EmailJobPayload } from "@xzy/queues";
import { createEmailJobProcessor } from "../processors/email.processor.js";

describe("email job processor", () => {
  it("delivers escaped verification email via EmailService", async () => {
    const send = vi.fn().mockResolvedValue({ messageId: "msg-123" });
    const emailService: EmailService = { send };
    const processor = createEmailJobProcessor(emailService);

    const job = {
      id: "job-1",
      data: {
        type: "verification",
        to: "alice@example.com",
        recipientName: "Alice <script>alert(1)</script>",
        actionUrl: "http://localhost:5173/verify-email?token=abc",
        idempotencyKey: "verify-1"
      }
    } as unknown as Job<EmailJobPayload>;

    const result = await processor(job);

    expect(result).toEqual({ messageId: "msg-123" });
    expect(send).toHaveBeenCalledTimes(1);
    const sent = send.mock.calls[0]![0];
    expect(sent.to).toBe("alice@example.com");
    expect(sent.html).not.toContain("<script>");
    expect(sent.html).toContain("&lt;script&gt;");
  });

  it("delivers password reset and security alert emails", async () => {
    const send = vi.fn().mockResolvedValue({ messageId: "msg-456" });
    const processor = createEmailJobProcessor({ send });

    await processor({
      id: "job-2",
      data: {
        type: "password_reset",
        to: "bob@example.com",
        recipientName: "Bob",
        actionUrl: "http://localhost:5173/reset-password?token=xyz",
        idempotencyKey: "reset-1"
      }
    } as unknown as Job<EmailJobPayload>);

    await processor({
      id: "job-3",
      data: {
        type: "security_alert",
        to: "bob@example.com",
        recipientName: "Bob",
        eventSummary: "Password changed",
        idempotencyKey: "sec-1"
      }
    } as unknown as Job<EmailJobPayload>);

    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]![0].subject).toContain("Reset");
    expect(send.mock.calls[1]![0].subject).toContain("security");
  });

  it("retries transient 4xx SMTP failures while preserving actionUrl until final attempt", async () => {
    const transientErr = Object.assign(
      new Error("421 Try again later for https://xzy.ai/verify-email?token=SENSITIVE_TOK"),
      { responseCode: 421 }
    );
    const send = vi.fn().mockRejectedValue(transientErr);
    const processor = createEmailJobProcessor({ send });

    const updateData = vi.fn().mockResolvedValue(undefined);
    const job = {
      id: "job-transient-1",
      attemptsMade: 0,
      opts: { attempts: 3 },
      data: {
        type: "verification",
        to: "alice@example.com",
        recipientName: "Alice",
        actionUrl: "https://xzy.ai/verify-email?token=SENSITIVE_TOK",
        idempotencyKey: "verify-transient-1"
      },
      updateData
    } as unknown as Job<EmailJobPayload>;

    let caught: unknown;
    try {
      await processor(job);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(UnrecoverableError);
    expect((caught as Error).message).not.toContain("SENSITIVE_TOK");
    expect(updateData).not.toHaveBeenCalled();
  });

  it("stops retrying permanent 550 SMTP hard bounces with UnrecoverableError and scrubs job data immediately", async () => {
    const bounceErr = Object.assign(
      new Error("550 5.1.1 User unknown for https://xzy.ai/reset-password?token=BOUNCE_TOK"),
      { responseCode: 550 }
    );
    const send = vi.fn().mockRejectedValue(bounceErr);
    const processor = createEmailJobProcessor({ send });

    let scrubbedPayload: EmailJobPayload | null = null;
    const updateData = vi.fn(async (next: EmailJobPayload) => {
      scrubbedPayload = next;
    });
    const job = {
      id: "job-bounce-1",
      attemptsMade: 0,
      opts: { attempts: 3 },
      data: {
        type: "password_reset",
        to: "bad@example.com",
        recipientName: "Bad User",
        actionUrl: "https://xzy.ai/reset-password?token=BOUNCE_TOK",
        idempotencyKey: "reset-bounce-1"
      },
      updateData
    } as unknown as Job<EmailJobPayload>;

    await expect(processor(job)).rejects.toBeInstanceOf(UnrecoverableError);
    expect(updateData).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(scrubbedPayload)).not.toContain("BOUNCE_TOK");
    expect(JSON.stringify(scrubbedPayload)).not.toContain("bad@example.com");
  });
});
