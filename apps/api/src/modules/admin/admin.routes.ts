import { Router, type Request, type Response } from "express";
import {
  adminCreateSupportMessageSchema,
  adminCreditAdjustSchema,
  adminUpdateSupportTicketSchema,
  adminUpdateUserStatusSchema,
  adminUserIdParamSchema,
  createPlanSchema,
  paymentIdParamSchema,
  planIdParamSchema,
  supportTicketIdParamSchema,
  updatePlanSchema
} from "@xzy/validation";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rate-limit.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/errors.js";
import type { CreditsController } from "../credits/credits.controller.js";
import type { PaymentsController } from "../payments/payments.controller.js";
import type { PlansController } from "../plans/plans.controller.js";
import type { SupportController } from "../support/support.controller.js";
import type { AdminController } from "./admin.controller.js";

export interface AdminRateLimitConfig {
  readWindowSeconds: number;
  readMaxRequests: number;
  mutationWindowSeconds: number;
  mutationMaxRequests: number;
}

export function createAdminRouter(
  plansController: PlansController,
  creditsController: CreditsController,
  paymentsController?: PaymentsController,
  adminController?: AdminController,
  supportController?: SupportController,
  rateLimitStore?: RateLimitStore,
  rateLimitConfig?: AdminRateLimitConfig
): Router {
  const router = Router();

  router.use(asyncHandler(requireAuth));
  router.use(requireRole("admin"));

  if (rateLimitStore) {
    const cfg = rateLimitConfig ?? {
      readWindowSeconds: 60,
      readMaxRequests: 60,
      mutationWindowSeconds: 900,
      mutationMaxRequests: 30
    };
    const keyFn = (req: Request) => req.auth?.user._id.toString() ?? req.ip ?? "unknown";
    const adminReadLimiter = createRateLimiter({
      store: rateLimitStore,
      prefix: "admin:read",
      windowSeconds: cfg.readWindowSeconds,
      maxRequests: cfg.readMaxRequests,
      keyFn
    });
    const adminMutationLimiter = createRateLimiter({
      store: rateLimitStore,
      prefix: "admin:mutation",
      windowSeconds: cfg.mutationWindowSeconds,
      maxRequests: cfg.mutationMaxRequests,
      keyFn,
      skip: (req) => req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS"
    });
    router.use(adminReadLimiter);
    router.use(adminMutationLimiter);
  }

  router.get("/ping", (_req: Request, res: Response) => {
    res.status(200).json({
      success: true,
      data: { ok: true, adminMfaVerified: true },
      meta: { requestId: String(res.locals.requestId) }
    });
  });

  if (adminController) {
    router.get("/overview", asyncHandler(adminController.getOverview));
    router.get("/analytics", asyncHandler(adminController.getAnalytics));
    router.get("/users", asyncHandler(adminController.listUsers));
    router.get(
      "/users/:userId",
      validateParams(adminUserIdParamSchema),
      asyncHandler(adminController.getUserDetail)
    );
    router.patch(
      "/users/:userId/status",
      validateParams(adminUserIdParamSchema),
      validateBody(adminUpdateUserStatusSchema),
      asyncHandler(adminController.updateUserStatus)
    );
    router.get("/jobs", asyncHandler(adminController.listJobs));
    router.get("/audit-logs", asyncHandler(adminController.listAuditLogs));
  }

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

  if (supportController) {
    router.get("/support/tickets", asyncHandler(supportController.listAdminTickets));
    router.get(
      "/support/tickets/:ticketId",
      validateParams(supportTicketIdParamSchema),
      asyncHandler(supportController.getAdminTicketDetail)
    );
    router.patch(
      "/support/tickets/:ticketId",
      validateParams(supportTicketIdParamSchema),
      validateBody(adminUpdateSupportTicketSchema),
      asyncHandler(supportController.updateAdminTicket)
    );
    router.post(
      "/support/tickets/:ticketId/messages",
      validateParams(supportTicketIdParamSchema),
      validateBody(adminCreateSupportMessageSchema),
      asyncHandler(supportController.addAdminMessage)
    );
  }

  return router;
}
