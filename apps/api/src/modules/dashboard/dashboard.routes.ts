import { Router } from "express";
import { requireAuth } from "../../middleware/auth.js";
import { asyncHandler } from "../../utils/errors.js";
import type { DashboardController } from "./dashboard.controller.js";

export function createDashboardRouter(controller: DashboardController): Router {
  const router = Router();
  router.use(asyncHandler(requireAuth));
  router.get("/overview", asyncHandler(controller.getOverview));
  return router;
}
