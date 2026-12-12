import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/errors.js";

export interface RateLimitStore {
  increment(key: string, windowSeconds: number): Promise<number>;
}

export function createRedisRateLimitStore(
  redis: {
    incr(key: string): Promise<number>;
    expire(key: string, seconds: number): Promise<number>;
    ttl?(key: string): Promise<number>;
  },
  keyPrefix = ""
): RateLimitStore {
  const normalizedPrefix = keyPrefix.trim().replace(/:+$/, "");
  return {
    async increment(key: string, windowSeconds: number): Promise<number> {
      const namespacedKey = normalizedPrefix ? `${normalizedPrefix}:${key}` : key;
      const count = await redis.incr(namespacedKey);
      if (count === 1) {
        await redis.expire(namespacedKey, windowSeconds);
      } else if (typeof redis.ttl === "function") {
        // Safeguard against a crash between incr() and expire() leaving a persistent key.
        const remaining = await redis.ttl(namespacedKey);
        if (remaining === -1) {
          await redis.expire(namespacedKey, windowSeconds);
        }
      }
      return count;
    }
  };
}

export function createMemoryRateLimitStore(): RateLimitStore {
  const hits = new Map<string, { count: number; expiresAt: number }>();
  return {
    async increment(key: string, windowSeconds: number): Promise<number> {
      const now = Date.now();
      const existing = hits.get(key);
      if (!existing || existing.expiresAt <= now) {
        hits.set(key, { count: 1, expiresAt: now + windowSeconds * 1000 });
        return 1;
      }
      existing.count += 1;
      return existing.count;
    }
  };
}

export interface RateLimiterOptions {
  store: RateLimitStore;
  prefix: string;
  windowSeconds: number;
  maxRequests: number;
  keyFn?: (req: Request) => string;
  skip?: (req: Request) => boolean;
}

export function createRateLimiter(options: RateLimiterOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (options.skip?.(req)) {
      next();
      return;
    }

    const suffix = options.keyFn ? options.keyFn(req) : (req.ip ?? "unknown");
    const key = `rl:${options.prefix}:${suffix}`;

    const count = await options.store.increment(key, options.windowSeconds);
    const remaining = Math.max(0, options.maxRequests - count);
    res.setHeader("X-RateLimit-Limit", String(options.maxRequests));
    res.setHeader("X-RateLimit-Remaining", String(remaining));

    if (count > options.maxRequests) {
      res.setHeader("Retry-After", String(options.windowSeconds));
      next(new AppError(429, "RATE_LIMITED", "Too many requests. Please try again later."));
      return;
    }

    next();
  };
}
