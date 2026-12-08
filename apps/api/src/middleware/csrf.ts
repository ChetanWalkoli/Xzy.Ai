import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/errors.js";

export const SESSION_COOKIE_NAME = "xzy_session";
export const CSRF_COOKIE_NAME = "xzy_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function extractOriginFromReferer(referer: string | undefined): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

export function createOriginValidationMiddleware(allowedOrigins: string[]) {
  const allowSet = new Set(allowedOrigins);

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }

    const origin = req.header("origin") ?? extractOriginFromReferer(req.header("referer"));
    if (origin && !allowSet.has(origin)) {
      next(new AppError(403, "ORIGIN_NOT_ALLOWED", "Request origin is not permitted."));
      return;
    }

    next();
  };
}

export function createCsrfMiddleware() {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }

    const sessionCookie = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    if (!sessionCookie) {
      next();
      return;
    }

    const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
    const csrfHeader = req.header(CSRF_HEADER_NAME);

    if (!csrfCookie || !csrfHeader) {
      next(new AppError(403, "CSRF_INVALID", "Missing CSRF token."));
      return;
    }

    const a = Buffer.from(csrfCookie, "utf8");
    const b = Buffer.from(csrfHeader, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      next(new AppError(403, "CSRF_INVALID", "Invalid CSRF token."));
      return;
    }

    next();
  };
}
