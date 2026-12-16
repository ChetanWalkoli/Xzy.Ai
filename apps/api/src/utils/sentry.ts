import * as Sentry from "@sentry/node";
import type { Breadcrumb, ErrorEvent } from "@sentry/node";

const SENSITIVE_KEY_PATTERN =
  /password|passwd|pass|secret|token|cookie|signature|authorization|inputtext|humanizedtext|originaltext|actionurl|email|razorpay_signature|csrf|apikey|api_key|smtp|dsn/i;
const SENSITIVE_HEADER_KEYS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-csrf-token",
  "x-razorpay-signature",
  "x-api-key"
]);
const HEALTH_PATH_PATTERN = /(?:^|\/)(?:api\/v1\/health|healthz)(?:$|\?)/i;

let sentryEnabled = false;

export function isHealthCheckNoise(target?: string): boolean {
  return Boolean(target && HEALTH_PATH_PATTERN.test(target));
}

export function shouldSampleApiTransaction(name: string | undefined, baseRate: number): number {
  if (isHealthCheckNoise(name)) {
    return 0;
  }
  return baseRate;
}

export function scrubSensitiveString(input: string): string {
  return input
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, "mongodb://<REDACTED>")
    .replace(/rediss?:\/\/[^\s"'<>]+/gi, "rediss://<REDACTED>")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\b(?:rzp_(?:live|test)_[A-Za-z0-9]+|AIza[0-9A-Za-z_-]{10,}|re_[0-9A-Za-z_-]{10,})\b/g, "[REDACTED_KEY]")
    .replace(/(^|[?&;\s])((?:token|secret|code|key|password)=)[^&\s"'<>]+/gi, "$1$2[REDACTED]")
    .replace(/https?:\/\/[^\s"'<>]+(?:verify-email|reset-password)[^\s"'<>]*/gi, "[REDACTED_URL]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]");
}

function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === "string") return scrubSensitiveString(value);
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = scrubValue(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function scrubSentryEvent<T extends ErrorEvent>(event: T): T {
  const cloned = { ...event };

  if (cloned.message) {
    cloned.message = scrubSensitiveString(cloned.message);
  }

  if (cloned.request) {
    const req = { ...cloned.request };
    delete req.cookies;
    delete req.data;
    if (req.url) req.url = scrubSensitiveString(req.url);
    if (typeof req.query_string === "string") {
      req.query_string = scrubSensitiveString(req.query_string);
    } else if (req.query_string !== undefined) {
      req.query_string = scrubValue(req.query_string) as typeof req.query_string;
    }
    if (req.headers) {
      const safeHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        safeHeaders[k] = SENSITIVE_HEADER_KEYS.has(k.toLowerCase())
          ? "[REDACTED]"
          : scrubSensitiveString(String(v));
      }
      req.headers = safeHeaders;
    }
    cloned.request = req;
  }

  if (cloned.user) {
    const safeUser: Record<string, unknown> = {};
    if (cloned.user.id !== undefined) safeUser.id = cloned.user.id;
    cloned.user = safeUser;
  }

  if (cloned.exception?.values) {
    cloned.exception = {
      ...cloned.exception,
      values: cloned.exception.values.map((ex) => ({
        ...ex,
        ...(ex.value ? { value: scrubSensitiveString(ex.value) } : {})
      }))
    };
  }

  if (cloned.extra) {
    cloned.extra = scrubValue(cloned.extra) as Record<string, unknown>;
  }

  if (cloned.tags) {
    cloned.tags = scrubValue(cloned.tags) as Record<string, string>;
  }

  return cloned;
}

export function scrubSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const url = typeof breadcrumb.data?.url === "string" ? breadcrumb.data.url : undefined;
  if (isHealthCheckNoise(url) || isHealthCheckNoise(breadcrumb.message)) {
    return null;
  }
  const next = { ...breadcrumb };
  if (next.message) next.message = scrubSensitiveString(next.message);
  if (next.data) next.data = scrubValue(next.data) as Record<string, unknown>;
  return next;
}

export function initApiSentry(config: {
  dsn: string;
  environment: string;
  release?: string;
  tracesSampleRate: number;
}): boolean {
  const dsn = config.dsn.trim();
  if (!dsn) {
    sentryEnabled = false;
    return false;
  }

  Sentry.init({
    dsn,
    environment: config.environment,
    ...(config.release?.trim() ? { release: config.release.trim() } : {}),
    initialScope: {
      tags: { service: "xzy-api" }
    },
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false
    },
    tracesSampler: (ctx) =>
      shouldSampleApiTransaction(
        ctx.name ?? (typeof ctx.attributes?.["http.target"] === "string" ? ctx.attributes["http.target"] : undefined),
        config.tracesSampleRate
      ),
    beforeSend: (event) => scrubSentryEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubSentryBreadcrumb(breadcrumb)
  });

  sentryEnabled = true;
  return true;
}

export function captureApiException(err: unknown, context?: Record<string, unknown>): void {
  if (!sentryEnabled) return;
  Sentry.withScope((scope) => {
    if (context) {
      scope.setExtras(scrubValue(context) as Record<string, unknown>);
    }
    Sentry.captureException(err);
  });
}

export async function flushApiSentry(timeoutMs = 2000): Promise<void> {
  if (!sentryEnabled) return;
  await Sentry.close(timeoutMs);
}
