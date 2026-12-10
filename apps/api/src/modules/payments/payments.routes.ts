import { Router } from "express";
import {
  createPaymentOrderSchema,
  paymentIdParamSchema,
  verifyPaymentSchema
} from "@xzy/validation";
import { requireAuth } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rate-limit.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/errors.js";
import type { PaymentsController } from "./payments.controller.js";

export function createPaymentsRouter(
  controller: PaymentsController,
  rateLimitStore: RateLimitStore
): Router {
  const router = Router();

  const orderLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "payments:orders",
    windowSeconds: 900,
    maxRequests: 20,
    keyFn: (req) => req.auth?.user._id.toString() ?? req.ip ?? "unknown"
  });

  const verifyLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "payments:verify",
    windowSeconds: 900,
    maxRequests: 30,
    keyFn: (req) => req.auth?.user._id.toString() ?? req.ip ?? "unknown"
  });

  router.use(asyncHandler(requireAuth));

  router.post(
    "/orders",
    orderLimiter,
    validateBody(createPaymentOrderSchema),
    asyncHandler(controller.createOrder)
  );
  router.post(
    "/verify",
    verifyLimiter,
    validateBody(verifyPaymentSchema),
    asyncHandler(controller.verifyCheckout)
  );
  router.get("/", asyncHandler(controller.listHistory));
  router.get("/history", asyncHandler(controller.listHistory));
  router.get(
    "/:paymentId/status",
    validateParams(paymentIdParamSchema),
    asyncHandler(controller.getStatusById)
  );
  router.get(
    "/:paymentId",
    validateParams(paymentIdParamSchema),
    asyncHandler(controller.getById)
  );

  return router;
}
