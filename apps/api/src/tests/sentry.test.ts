import { describe, expect, it } from "vitest";
import type { ErrorEvent } from "@sentry/node";
import {
  initApiSentry,
  scrubSentryBreadcrumb,
  scrubSentryEvent
} from "../utils/sentry.js";

describe("Stage E.3: API Sentry configuration & PII scrubbing", () => {
  it("stays disabled when SENTRY_DSN is empty", () => {
    expect(
      initApiSentry({ dsn: "", environment: "test", tracesSampleRate: 0.05 })
    ).toBe(false);
    expect(
      initApiSentry({ dsn: "   ", environment: "test", tracesSampleRate: 0.05 })
    ).toBe(false);
  });

  it("scrubs passwords, tokens, cookies, signatures, email URLs, and humanization text", () => {
    const rawEvent = {
      message: "Failed for alice@example.com at https://xzy.ai/reset-password?token=RAW_TOKEN_99",
      request: {
        url: "https://api.xzy.ai/api/v1/auth/verify-email?token=SECRET_TOK",
        query_string: "token=SECRET_TOK",
        cookies: { xzy_session: "RAW_SESSION" },
        data: { password: "SuperSecretPassword!", inputText: "Private essay text" },
        headers: {
          authorization: "Bearer SECRET_JWT",
          cookie: "xzy_session=RAW_SESSION",
          "x-csrf-token": "CSRF_123",
          "x-razorpay-signature": "SIG_HEX",
          "user-agent": "Chrome"
        }
      },
      user: {
        id: "user_123",
        email: "alice@example.com",
        ip_address: "203.0.113.5"
      },
      extra: {
        inputText: "Sensitive customer document",
        humanizedText: "Sensitive rewritten document",
        actionUrl: "https://xzy.ai/verify-email?token=VERIFY_SECRET",
        safeCount: 42
      },
      exception: {
        values: [
          {
            type: "Error",
            value: "SMTP failed for bob@company.com with ?token=ABC123"
          }
        ]
      }
    } as unknown as ErrorEvent;

    const scrubbed = scrubSentryEvent(rawEvent);
    const serialized = JSON.stringify(scrubbed);

    expect(serialized).not.toContain("RAW_TOKEN_99");
    expect(serialized).not.toContain("SECRET_TOK");
    expect(serialized).not.toContain("RAW_SESSION");
    expect(serialized).not.toContain("SuperSecretPassword");
    expect(serialized).not.toContain("Private essay text");
    expect(serialized).not.toContain("Sensitive customer document");
    expect(serialized).not.toContain("Sensitive rewritten document");
    expect(serialized).not.toContain("VERIFY_SECRET");
    expect(serialized).not.toContain("alice@example.com");
    expect(serialized).not.toContain("bob@company.com");
    expect(serialized).not.toContain("SIG_HEX");
    expect(serialized).not.toContain("CSRF_123");
    expect(scrubbed.user).toEqual({ id: "user_123" });
    expect(scrubbed.request?.cookies).toBeUndefined();
    expect(scrubbed.request?.data).toBeUndefined();
    expect(scrubbed.extra?.safeCount).toBe(42);
  });

  it("scrubs sensitive breadcrumb fields", () => {
    const bc = scrubSentryBreadcrumb({
      message: "Redirecting to https://xzy.ai/verify-email?token=TOK_BC",
      data: {
        password: "pw",
        originalText: "Private text",
        status: 500
      }
    });
    expect(bc.message).toContain("[REDACTED_URL]");
    expect(bc.data?.password).toBe("[REDACTED]");
    expect(bc.data?.originalText).toBe("[REDACTED]");
    expect(bc.data?.status).toBe(500);
  });
});
