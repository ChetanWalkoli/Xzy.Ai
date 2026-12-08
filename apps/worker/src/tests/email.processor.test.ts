import { describe, expect, it, vi } from "vitest";
import type { Job } from "bullmq";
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
});
