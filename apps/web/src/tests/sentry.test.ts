import { describe, expect, it } from "vitest";
import type { ErrorEvent } from "@sentry/react";
import {
  initWebSentry,
  scrubWebSentryBreadcrumb,
  scrubWebSentryEvent
} from "../lib/sentry";

describe("Stage E.3: Web Sentry configuration & PII scrubbing", () => {
  it("remains disabled when VITE_SENTRY_DSN is absent", () => {
    expect(initWebSentry({ dsn: "" })).toBe(false);
  });

  it("scrubs cookies, passwords, email links, and humanizer text from browser events", () => {
    const scrubbed = scrubWebSentryEvent({
      message: "Error for alice@example.com at https://xzy.ai/verify-email?token=WEB_TOK",
      request: {
        url: "https://xzy.ai/verify-email?token=WEB_TOK",
        cookies: { xzy_csrf: "CSRF" },
        data: { password: "secret", inputText: "Draft content" }
      },
      extra: {
        inputText: "Confidential text",
        humanizedText: "Output text",
        route: "/humanizer"
      }
    } as unknown as ErrorEvent);

    const json = JSON.stringify(scrubbed);
    expect(json).not.toContain("WEB_TOK");
    expect(json).not.toContain("alice@example.com");
    expect(json).not.toContain("Confidential text");
    expect(json).not.toContain("Output text");
    expect(json).not.toContain("Draft content");
    expect(scrubbed.request?.cookies).toBeUndefined();
    expect(scrubbed.request?.data).toBeUndefined();
    expect(scrubbed.extra?.route).toBe("/humanizer");

    const bc = scrubWebSentryBreadcrumb({
      message: "Navigated to https://xzy.ai/reset-password?token=NAV_TOK",
      data: { email: "test@example.com", ok: true }
    });
    expect(bc).not.toBeNull();
    expect(bc?.message).not.toContain("NAV_TOK");
    expect(bc?.data?.email).toBe("[REDACTED]");
    expect(bc?.data?.ok).toBe(true);

    expect(
      scrubWebSentryBreadcrumb({
        category: "fetch",
        data: { url: "https://api.xzy.ai/api/v1/health" }
      })
    ).toBeNull();
  });
});
