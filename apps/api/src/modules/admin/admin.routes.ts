import { Router, type Request, type Response } from "express";
import {
  adminCreditAdjustSchema,
  createPlanSchema,
  paymentIdParamSchema,
  planIdParamSchema,
  updatePlanSchema
} from "@xzy/validation";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/errors.js";
import type { CreditsController } from "../credits/credits.controller.js";
import type { PaymentsController } from "../payments/payments.controller.js";
import type { PlansController } from "../plans/plans.controller.js";

export function createAdminRouter(
  plansController: PlansController,
  creditsController: CreditsController,
  paymentsController?: PaymentsController
): Router {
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

  router.get("/plans", asyncHandler(plansController.listAllAdmin));
  router.post("/plans", validateBody(createPlanSchema), asyncHandler(plansController.createAdmin));
  router.patch(
    "/plans/:planId",
    validateParams(planIdParamSchema),
    validateBody(updatePlanSchema),
    asyncHandler(plansController.updateAdmin)
  );

  router.post(
    "/credits/adjust",
    validateBody(adminCreditAdjustSchema),
    asyncHandler(creditsController.adjustAdmin)
  );

  if (paymentsController) {
    router.get("/payments", asyncHandler(paymentsController.listAdmin));
    router.get(
      "/payments/:paymentId",
      validateParams(paymentIdParamSchema),
      asyncHandler(paymentsController.getAdminById)
    );
    router.get("/webhook-events", asyncHandler(paymentsController.listWebhookEventsAdmin));
  }

  return router;
}
