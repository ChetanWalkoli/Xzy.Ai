import { Router } from "express";
import { jobIdParamSchema, submitHumanizationSchema } from "@xzy/validation";
import { requireAuth } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rate-limit.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/errors.js";
import type { HumanizationsController } from "./humanizations.controller.js";

export function createHumanizationsRouter(
  controller: HumanizationsController,
  rateLimitStore: RateLimitStore
): Router {
  const router = Router();

  const submitLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "humanizer:submit",
    windowSeconds: 60,
    maxRequests: 20,
    keyFn: (req) => req.auth?.user._id.toString() ?? req.ip ?? "unknown"
  });

  router.use(asyncHandler(requireAuth));

  router.get("/", asyncHandler(controller.listHistory));
  router.post(
    "/",
    submitLimiter,
    validateBody(submitHumanizationSchema),
    asyncHandler(controller.submit)
  );
  router.get("/:jobId", validateParams(jobIdParamSchema), asyncHandler(controller.getStatus));
  router.get(
    "/:jobId/result",
    validateParams(jobIdParamSchema),
    asyncHandler(controller.getResult)
  );
  router.post(
    "/:jobId/cancel",
    validateParams(jobIdParamSchema),
    asyncHandler(controller.cancel)
  );

  return router;
}
