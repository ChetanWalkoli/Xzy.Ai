import { Router } from "express";
import {
  createSupportMessageSchema,
  createSupportTicketSchema,
  supportTicketIdParamSchema
} from "@xzy/validation";
import { requireAuth } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rate-limit.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/errors.js";
import type { SupportController } from "./support.controller.js";

export function createSupportRouter(
  controller: SupportController,
  rateLimitStore: RateLimitStore
): Router {
  const router = Router();
  const createTicketLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "support:create",
    windowSeconds: 3600,
    maxRequests: 10,
    keyFn: (req) => req.auth?.user._id.toString() ?? req.ip ?? "unknown"
  });
  const replyLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "support:reply",
    windowSeconds: 3600,
    maxRequests: 30,
    keyFn: (req) => req.auth?.user._id.toString() ?? req.ip ?? "unknown"
  });

  router.use(asyncHandler(requireAuth));

  router.post(
    "/tickets",
    createTicketLimiter,
    validateBody(createSupportTicketSchema),
    asyncHandler(controller.createUserTicket)
  );
  router.get("/tickets", asyncHandler(controller.listUserTickets));
  router.get(
    "/tickets/:ticketId",
    validateParams(supportTicketIdParamSchema),
    asyncHandler(controller.getUserTicketDetail)
  );
  router.post(
    "/tickets/:ticketId/messages",
    replyLimiter,
    validateParams(supportTicketIdParamSchema),
    validateBody(createSupportMessageSchema),
    asyncHandler(controller.addUserMessage)
  );

  return router;
}
