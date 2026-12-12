import { Router } from "express";
import { createDeletionRequestSchema } from "@xzy/validation";
import { requireAuth } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rate-limit.js";
import { validateBody } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/errors.js";
import type { PrivacyController } from "./privacy.controller.js";

export function createPrivacyRouter(
  controller: PrivacyController,
  rateLimitStore: RateLimitStore
): Router {
  const router = Router();
  const exportLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "privacy:export",
    windowSeconds: 3600,
    maxRequests: 5,
    keyFn: (req) => req.auth?.user._id.toString() ?? req.ip ?? "unknown"
  });
  const deletionLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "privacy:delete",
    windowSeconds: 3600,
    maxRequests: 5,
    keyFn: (req) => req.auth?.user._id.toString() ?? req.ip ?? "unknown"
  });

  router.use(asyncHandler(requireAuth));

  router.get("/export", exportLimiter, asyncHandler(controller.exportData));
  router.get("/deletion-request", asyncHandler(controller.getDeletionRequest));
  router.post(
    "/deletion-request",
    deletionLimiter,
    validateBody(createDeletionRequestSchema),
    asyncHandler(controller.requestDeletion)
  );

  return router;
}
