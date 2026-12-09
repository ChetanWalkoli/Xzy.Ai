import { Router } from "express";
import { planSlugParamSchema } from "@xzy/validation";
import { validateParams } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/errors.js";
import type { PlansController } from "./plans.controller.js";

export function createPlansRouter(controller: PlansController): Router {
  const router = Router();

  router.get("/", asyncHandler(controller.listPublic));
  router.get("/:slug", validateParams(planSlugParamSchema), asyncHandler(controller.getBySlug));

  return router;
}
