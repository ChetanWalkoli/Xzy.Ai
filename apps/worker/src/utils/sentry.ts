import * as Sentry from "@sentry/node";
import type { Breadcrumb, ErrorEvent } from "@sentry/node";

const SENSITIVE_KEY_PATTERN =
  /password|passwd|pass|secret|token|cookie|signature|authorization|inputtext|humanizedtext|originaltext|actionurl|email|csrf|apikey|api_key|smtp|dsn/i;

let sentryEnabled = false;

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
      out[key] = SENSITIVE_KEY_PATTERN.test(key) ? "[REDACTED]" : scrubValue(val, depth + 1);
    }
    return out;
  }
  return value;
}

export function scrubWorkerSentryEvent<T extends ErrorEvent>(event: T): T {
  const cloned = { ...event };
  if (cloned.message) cloned.message = scrubSensitiveString(cloned.message);
  if (cloned.user) {
    cloned.user = cloned.user.id !== undefined ? { id: cloned.user.id } : {};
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
  if (cloned.extra) cloned.extra = scrubValue(cloned.extra) as Record<string, unknown>;
  if (cloned.tags) cloned.tags = scrubValue(cloned.tags) as Record<string, string>;
  return cloned;
}

export function scrubWorkerSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  const next = { ...breadcrumb };
  if (next.message) next.message = scrubSensitiveString(next.message);
  if (next.data) next.data = scrubValue(next.data) as Record<string, unknown>;
  return next;
}

export function initWorkerSentry(config: {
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
      tags: { service: "xzy-worker" }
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
    tracesSampleRate: config.tracesSampleRate,
    beforeSend: (event) => scrubWorkerSentryEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubWorkerSentryBreadcrumb(breadcrumb)
  });

  sentryEnabled = true;
  return true;
}

export function captureWorkerException(err: unknown, context?: Record<string, unknown>): void {
  if (!sentryEnabled) return;
  Sentry.withScope((scope) => {
    if (context) {
      scope.setExtras(scrubValue(context) as Record<string, unknown>);
    }
    Sentry.captureException(err);
  });
}

export async function flushWorkerSentry(timeoutMs = 2000): Promise<void> {
  if (!sentryEnabled) return;
  await Sentry.close(timeoutMs);
}
