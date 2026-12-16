import * as Sentry from "@sentry/react";
import type { Breadcrumb, ErrorEvent } from "@sentry/react";

const SENSITIVE_KEY_PATTERN =
  /password|passwd|pass|secret|token|cookie|signature|authorization|inputtext|humanizedtext|originaltext|actionurl|email|csrf|apikey|api_key|dsn/i;
const HEALTH_PATH_PATTERN = /(?:^|\/)(?:api\/v1\/health|healthz)(?:$|\?)/i;

export function scrubWebSensitiveString(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\b(?:rzp_(?:live|test)_[A-Za-z0-9]+|AIza[0-9A-Za-z_-]{10,}|re_[0-9A-Za-z_-]{10,})\b/g, "[REDACTED_KEY]")
    .replace(/(^|[?&;\s])((?:token|secret|code|key|password)=)[^&\s"'<>]+/gi, "$1$2[REDACTED]")
    .replace(/https?:\/\/[^\s"'<>]+(?:verify-email|reset-password)[^\s"'<>]*/gi, "[REDACTED_URL]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]");
}

function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === "string") return scrubWebSensitiveString(value);
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_PATTERN.test(key) ? "[REDACTED]" : scrubValue(val, depth + 1);
    }
    return out;
  }
  return value;
}

export function scrubWebSentryEvent<T extends ErrorEvent>(event: T): T {
  const cloned = { ...event };
  if (cloned.message) cloned.message = scrubWebSensitiveString(cloned.message);
  if (cloned.request) {
    const req = { ...cloned.request };
    delete req.cookies;
    delete req.data;
    if (req.url) req.url = scrubWebSensitiveString(req.url);
    if (typeof req.query_string === "string") {
      req.query_string = scrubWebSensitiveString(req.query_string);
    } else if (req.query_string !== undefined) {
      req.query_string = scrubValue(req.query_string) as typeof req.query_string;
    }
    cloned.request = req;
  }
  if (cloned.user) {
    cloned.user = cloned.user.id !== undefined ? { id: cloned.user.id } : {};
  }
  if (cloned.exception?.values) {
    cloned.exception = {
      ...cloned.exception,
      values: cloned.exception.values.map((ex) => ({
        ...ex,
        ...(ex.value ? { value: scrubWebSensitiveString(ex.value) } : {})
      }))
    };
  }
  if (cloned.extra) cloned.extra = scrubValue(cloned.extra) as Record<string, unknown>;
  if (cloned.tags) cloned.tags = scrubValue(cloned.tags) as Record<string, string>;
  return cloned;
}

export function scrubWebSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const url = typeof breadcrumb.data?.url === "string" ? breadcrumb.data.url : undefined;
  if ((url && HEALTH_PATH_PATTERN.test(url)) || (breadcrumb.message && HEALTH_PATH_PATTERN.test(breadcrumb.message))) {
    return null;
  }
  const next = { ...breadcrumb };
  if (next.message) next.message = scrubWebSensitiveString(next.message);
  if (next.data) next.data = scrubValue(next.data) as Record<string, unknown>;
  return next;
}

export function initWebSentry(config?: {
  dsn?: string;
  environment?: string;
  release?: string;
  tracesSampleRate?: number;
}): boolean {
  const dsn = (config?.dsn ?? import.meta.env.VITE_SENTRY_DSN ?? "").trim();
  if (!dsn) {
    return false;
  }

  const rawRate = config?.tracesSampleRate ?? Number(import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE ?? "0.05");
  const tracesSampleRate = Number.isFinite(rawRate) && rawRate >= 0 && rawRate <= 1 ? rawRate : 0.05;
  const release = (config?.release ?? import.meta.env.VITE_SENTRY_RELEASE ?? "").trim();

  Sentry.init({
    dsn,
    environment: config?.environment ?? import.meta.env.MODE,
    ...(release ? { release } : {}),
    initialScope: {
      tags: { service: "xzy-web" }
    },
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
      stackFrameVariables: false
    },
    tracesSampler: (ctx) =>
      ctx.name && HEALTH_PATH_PATTERN.test(ctx.name) ? 0 : tracesSampleRate,
    beforeSend: (event) => scrubWebSentryEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubWebSentryBreadcrumb(breadcrumb)
  });

  return true;
}
