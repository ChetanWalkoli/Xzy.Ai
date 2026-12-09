import { Router } from "express";
import { requireAuth } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rate-limit.js";
import { asyncHandler } from "../../utils/errors.js";
import type { PlansController } from "../plans/plans.controller.js";

export function createBillingRouter(
  controller: PlansController,
  rateLimitStore: RateLimitStore
): Router {
  const router = Router();

  const activateLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "billing:free-plan",
    windowSeconds: 3600,
    maxRequests: 5,
    keyFn: (req) => req.auth?.user._id.toString() ?? req.ip ?? "unknown"
  });

  router.use(asyncHandler(requireAuth));
  router.get("/plan", asyncHandler(controller.getCurrentBillingPlan));
  router.post(
    "/activate-free-plan",
    activateLimiter,
    asyncHandler(controller.activateFreePlan)
  );

  return router;
}
