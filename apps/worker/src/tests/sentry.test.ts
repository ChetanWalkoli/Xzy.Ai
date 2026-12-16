import { describe, expect, it } from "vitest";
import type { ErrorEvent } from "@sentry/node";
import {
  initWorkerSentry,
  scrubWorkerSentryBreadcrumb,
  scrubWorkerSentryEvent
} from "../utils/sentry.js";

describe("Stage E.3: Worker Sentry configuration & PII scrubbing", () => {
  it("does not enable Sentry when DSN is empty", () => {
    expect(initWorkerSentry({ dsn: "", environment: "test", tracesSampleRate: 0.05 })).toBe(false);
  });

  it("scrubs humanization text, email URLs, and secrets from worker events and breadcrumbs", () => {
    const scrubbed = scrubWorkerSentryEvent({
      message: "Worker failed for user@example.com https://xzy.ai/reset-password?token=TOK1",
      extra: {
        inputText: "User essay",
        humanizedText: "Rewritten essay",
        actionUrl: "https://xzy.ai/verify-email?token=TOK2",
        jobId: "hum_123"
      }
    } as unknown as ErrorEvent);

    const json = JSON.stringify(scrubbed);
    expect(json).not.toContain("User essay");
    expect(json).not.toContain("Rewritten essay");
    expect(json).not.toContain("TOK1");
    expect(json).not.toContain("TOK2");
    expect(json).not.toContain("user@example.com");
    expect(scrubbed.extra?.jobId).toBe("hum_123");

    const bc = scrubWorkerSentryBreadcrumb({
      message: "Processing ?token=SECRET_BC",
      data: { password: "p", queue: "email-jobs" }
    });
    expect(bc.message).not.toContain("SECRET_BC");
    expect(bc.data?.password).toBe("[REDACTED]");
    expect(bc.data?.queue).toBe("email-jobs");

    const providerScrubbed = scrubWorkerSentryEvent({
      message:
        "Worker error mongodb+srv://u:secretpw@c.mongodb.net/xzy_prod rediss://:rpw@r:6379 AIzaSyWorkerSecret12345 re_WorkerResend12345",
      extra: { smtpPass: "smtp_pw_123", queue: "humanizer-jobs" }
    } as unknown as ErrorEvent);
    const providerJson = JSON.stringify(providerScrubbed);
    expect(providerJson).not.toContain("secretpw");
    expect(providerJson).not.toContain("rpw");
    expect(providerJson).not.toContain("AIzaSyWorkerSecret12345");
    expect(providerJson).not.toContain("re_WorkerResend12345");
    expect(providerScrubbed.extra?.smtpPass).toBe("[REDACTED]");
    expect(providerScrubbed.extra?.queue).toBe("humanizer-jobs");
  });
});
