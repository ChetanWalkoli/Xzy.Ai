import { Router, type Request, type Response } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { asyncHandler } from "../../utils/errors.js";

export function createAdminRouter(): Router {
  const router = Router();

  router.use(asyncHandler(requireAuth));
  router.use(requireRole("admin"));

  router.get("/ping", (_req: Request, res: Response) => {
    res.status(200).json({
      success: true,
      data: { ok: true, adminMfaVerified: true },
      meta: { requestId: String(res.locals.requestId) }
    });
  });

  return router;
}
