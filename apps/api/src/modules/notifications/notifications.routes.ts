import { Router } from "express";
import { notificationIdParamSchema, updateNotificationPreferencesSchema } from "@xzy/validation";
import { requireAuth } from "../../middleware/auth.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/errors.js";
import type { NotificationsController } from "./notifications.controller.js";

export function createNotificationsRouter(controller: NotificationsController): Router {
  const router = Router();

  router.use(asyncHandler(requireAuth));

  router.get("/", asyncHandler(controller.list));
  router.patch(
    "/:notificationId/read",
    validateParams(notificationIdParamSchema),
    asyncHandler(controller.markRead)
  );
  router.post("/read-all", asyncHandler(controller.markAllRead));
  router.get("/preferences", asyncHandler(controller.getPreferences));
  router.patch(
    "/preferences",
    validateBody(updateNotificationPreferencesSchema),
    asyncHandler(controller.updatePreferences)
  );

  return router;
}
