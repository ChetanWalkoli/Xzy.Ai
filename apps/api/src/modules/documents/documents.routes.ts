import { Router } from "express";
import {
  createDocumentSchema,
  documentIdParamSchema,
  updateDocumentSchema
} from "@xzy/validation";
import { requireAuth } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rate-limit.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/errors.js";
import type { DocumentsController } from "./documents.controller.js";

export function createDocumentsRouter(
  controller: DocumentsController,
  rateLimitStore: RateLimitStore
): Router {
  const router = Router();
  const writeLimiter = createRateLimiter({
    store: rateLimitStore,
    prefix: "documents:write",
    windowSeconds: 900,
    maxRequests: 60,
    keyFn: (req) => req.auth?.user._id.toString() ?? req.ip ?? "unknown"
  });

  router.use(asyncHandler(requireAuth));

  router.get("/", asyncHandler(controller.list));
  router.post(
    "/",
    writeLimiter,
    validateBody(createDocumentSchema),
    asyncHandler(controller.create)
  );
  router.get(
    "/:documentId",
    validateParams(documentIdParamSchema),
    asyncHandler(controller.getById)
  );
  router.patch(
    "/:documentId",
    writeLimiter,
    validateParams(documentIdParamSchema),
    validateBody(updateDocumentSchema),
    asyncHandler(controller.update)
  );
  router.delete(
    "/:documentId",
    writeLimiter,
    validateParams(documentIdParamSchema),
    asyncHandler(controller.remove)
  );

  return router;
}
