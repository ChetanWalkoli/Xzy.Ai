import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/errors.js";

export interface RateLimitStore {
  increment(key: string, windowSeconds: number): Promise<number>;
}

export function createRedisRateLimitStore(redis: {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}): RateLimitStore {
  return {
    async increment(key: string, windowSeconds: number): Promise<number> {
      const count = await redis.incr(key);
      if (count === 1) {
        await redis.expire(key, windowSeconds);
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
}

export function createRateLimiter(options: RateLimiterOptions) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const suffix = options.keyFn ? options.keyFn(req) : (req.ip ?? "unknown");
    const key = `rl:${options.prefix}:${suffix}`;

    const count = await options.store.increment(key, options.windowSeconds);
    if (count > options.maxRequests) {
      next(new AppError(429, "RATE_LIMITED", "Too many requests. Please try again later."));
      return;
    }

    next();
  };
}
