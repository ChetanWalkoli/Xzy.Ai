import { Router } from "express";
import { requireAuth } from "../../middleware/auth.js";
import { asyncHandler } from "../../utils/errors.js";
import type { CreditsController } from "./credits.controller.js";

export function createCreditsRouter(controller: CreditsController): Router {
  const router = Router();

  router.use(asyncHandler(requireAuth));
  router.get("/wallet", asyncHandler(controller.getWallet));
  router.get("/history", asyncHandler(controller.getHistory));
  router.get("/summary", asyncHandler(controller.getSummary));

  return router;
}
