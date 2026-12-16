import { describe, expect, it } from "vitest";
import type { ErrorEvent } from "@sentry/node";
import {
  initApiSentry,
  scrubSentryBreadcrumb,
  scrubSentryEvent,
  shouldSampleApiTransaction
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
    expect(bc).not.toBeNull();
    expect(bc?.message).toContain("[REDACTED_URL]");
    expect(bc?.data?.password).toBe("[REDACTED]");
    expect(bc?.data?.originalText).toBe("[REDACTED]");
    expect(bc?.data?.status).toBe(500);
  });

  it("filters health-check noise and scrubs DB/Redis URIs and provider API keys", () => {
    expect(shouldSampleApiTransaction("GET /api/v1/health", 0.05)).toBe(0);
    expect(shouldSampleApiTransaction("GET /healthz", 0.05)).toBe(0);
    expect(shouldSampleApiTransaction("POST /api/v1/payments/orders", 0.05)).toBe(0.05);

    expect(
      scrubSentryBreadcrumb({
        category: "http",
        data: { url: "https://api.xzy.ai/api/v1/health" }
      })
    ).toBeNull();

    const scrubbed = scrubSentryEvent({
      message:
        "Failed connecting mongodb+srv://u:dbpass@cluster.mongodb.net/xzy_prod and rediss://default:redispw@redis.host:6379 with Bearer JWT_XYZ rzp_live_AbCdEf123 AIzaSyFakeKeyValue12345 re_FakeResendKey12345",
      extra: {
        apiKey: "raw-api-key",
        smtpPass: "raw-smtp-pass",
        safeTag: "ok"
      }
    } as unknown as ErrorEvent);

    const serialized = JSON.stringify(scrubbed);
    expect(serialized).not.toContain("dbpass");
    expect(serialized).not.toContain("redispw");
    expect(serialized).not.toContain("JWT_XYZ");
    expect(serialized).not.toContain("rzp_live_AbCdEf123");
    expect(serialized).not.toContain("AIzaSyFakeKeyValue12345");
    expect(serialized).not.toContain("re_FakeResendKey12345");
    expect(scrubbed.extra?.apiKey).toBe("[REDACTED]");
    expect(scrubbed.extra?.smtpPass).toBe("[REDACTED]");
    expect(scrubbed.extra?.safeTag).toBe("ok");
  });
});
