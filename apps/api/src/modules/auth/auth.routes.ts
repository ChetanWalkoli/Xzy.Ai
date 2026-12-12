import { Router } from "express";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  mfaCodeSchema,
  mfaRecoverySchema,
  registerSchema,
  resetPasswordSchema,
  sessionIdParamSchema,
  verifyEmailSchema
} from "@xzy/validation";
import { requireAuth } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rate-limit.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/errors.js";
import type { AuthController } from "./auth.controller.js";

export interface AuthRateLimitConfig {
  registerMaxRequests?: number;
}

export function createAuthRouter(
  controller: AuthController,
  rateLimitStore: RateLimitStore,
  rateLimitConfig?: AuthRateLimitConfig
): Router {
  const router = Router();

  const registerLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "auth:register",
    windowSeconds: 3600,
    maxRequests: rateLimitConfig?.registerMaxRequests ?? 10
  });

  const loginLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "auth:login",
    windowSeconds: 900,
    maxRequests: 10,
    keyFn: (req) => `${req.ip ?? "unknown"}:${String((req.body as { email?: string })?.email ?? "")}`
  });

  const verifyLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "auth:verify",
    windowSeconds: 900,
    maxRequests: 10
  });

  const forgotLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "auth:forgot",
    windowSeconds: 900,
    maxRequests: 5
  });

  const mfaLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "auth:mfa",
    windowSeconds: 900,
    maxRequests: 10,
    keyFn: (req) => req.auth?.user._id.toString() ?? req.ip ?? "unknown"
  });

  router.post(
    "/register",
    registerLimiter,
    validateBody(registerSchema),
    asyncHandler(controller.register)
  );
  router.post(
    "/verify-email",
    verifyLimiter,
    validateBody(verifyEmailSchema),
    asyncHandler(controller.verifyEmail)
  );
  router.post(
    "/resend-verification",
    asyncHandler(requireAuth),
    verifyLimiter,
    asyncHandler(controller.resendVerification)
  );
  router.post(
    "/login",
    loginLimiter,
    validateBody(loginSchema),
    asyncHandler(controller.login)
  );
  router.post("/logout", asyncHandler(requireAuth), asyncHandler(controller.logout));
  router.post("/logout-all", asyncHandler(requireAuth), asyncHandler(controller.logoutAll));
  router.get("/me", asyncHandler(requireAuth), asyncHandler(controller.me));
  router.get("/sessions", asyncHandler(requireAuth), asyncHandler(controller.listSessions));
  router.delete(
    "/sessions/:sessionId",
    asyncHandler(requireAuth),
    validateParams(sessionIdParamSchema),
    asyncHandler(controller.revokeSession)
  );
  router.post(
    "/forgot-password",
    forgotLimiter,
    validateBody(forgotPasswordSchema),
    asyncHandler(controller.forgotPassword)
  );
  router.post(
    "/reset-password",
    forgotLimiter,
    validateBody(resetPasswordSchema),
    asyncHandler(controller.resetPassword)
  );
  router.post(
    "/change-password",
    asyncHandler(requireAuth),
    validateBody(changePasswordSchema),
    asyncHandler(controller.changePassword)
  );

  // Admin TOTP MFA endpoints (require active session; role === "admin" checked in service)
  router.post(
    "/mfa/enroll",
    asyncHandler(requireAuth),
    mfaLimiter,
    asyncHandler(controller.enrollMfa)
  );
  router.post(
    "/mfa/verify-enrollment",
    asyncHandler(requireAuth),
    mfaLimiter,
    validateBody(mfaCodeSchema),
    asyncHandler(controller.verifyMfaEnrollment)
  );
  router.post(
    "/mfa/verify",
    asyncHandler(requireAuth),
    mfaLimiter,
    validateBody(mfaCodeSchema),
    asyncHandler(controller.verifyMfa)
  );
  router.post(
    "/mfa/recovery",
    asyncHandler(requireAuth),
    mfaLimiter,
    validateBody(mfaRecoverySchema),
    asyncHandler(controller.verifyMfaRecovery)
  );

  return router;
}
