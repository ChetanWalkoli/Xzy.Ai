import type { NextFunction, Request, Response } from "express";
import { SessionModel, UserModel, type SessionDocument, type UserDocument } from "@xzy/database";
import type { UserRole } from "@xzy/shared-types";
import { SESSION_COOKIE_NAME } from "./csrf.js";
import { sha256Hex } from "../utils/crypto.js";
import { AppError } from "../utils/errors.js";

export interface AuthContext {
  user: UserDocument;
  session: SessionDocument;
  mfaVerified: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const rawToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (!rawToken) {
    next(new AppError(401, "UNAUTHORIZED", "Authentication required."));
    return;
  }

  const tokenHash = sha256Hex(rawToken);
  const now = new Date();

  const session = await SessionModel.findOne({
    tokenHash,
    revokedAt: null,
    expiresAt: { $gt: now }
  });

  if (!session) {
    next(new AppError(401, "UNAUTHORIZED", "Session is invalid or expired."));
    return;
  }

  const user = await UserModel.findById(session.userId);
  if (!user || user.status !== "active") {
    next(new AppError(401, "UNAUTHORIZED", "Account is unavailable."));
    return;
  }

  await SessionModel.updateOne({ _id: session._id }, { $set: { lastActiveAt: now } });

  const mfaVerified = user.role === "admin" ? session.mfaVerifiedAt !== null && user.mfa.enabled : true;

  req.auth = {
    user,
    session,
    mfaVerified
  };

  next();
}

export function requireRole(role: UserRole) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication required."));
      return;
    }

    if (req.auth.user.role !== role) {
      next(new AppError(403, "FORBIDDEN", "Insufficient permissions."));
      return;
    }

    if (role === "admin" && !req.auth.mfaVerified) {
      next(
        new AppError(
          403,
          "MFA_REQUIRED",
          "Administrator accounts must complete TOTP MFA verification."
        )
      );
      return;
    }

    next();
  };
}
