import type { Request, Response } from "express";
import {
  notificationListQuerySchema,
  type UpdateNotificationPreferencesInput
} from "@xzy/validation";
import { AppError } from "../../utils/errors.js";
import type { NotificationsService } from "./notifications.service.js";

export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  list = async (req: Request, res: Response): Promise<void> => {
    const parsed = notificationListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid notifications query parameters.");
    }
    const { notifications, unreadCount, total } = await this.service.listNotifications(
      req.auth!.user._id,
      parsed.data
    );
    res.status(200).json({
      success: true,
      data: { notifications, unreadCount },
      meta: {
        requestId: String(res.locals.requestId),
        pagination: {
          page: parsed.data.page,
          limit: parsed.data.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / parsed.data.limit))
        }
      }
    });
  };

  markRead = async (req: Request, res: Response): Promise<void> => {
    const notification = await this.service.markAsRead(
      req.auth!.user._id,
      String(req.params.notificationId)
    );
    res.status(200).json({
      success: true,
      data: { notification },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  markAllRead = async (req: Request, res: Response): Promise<void> => {
    const updatedCount = await this.service.markAllAsRead(req.auth!.user._id);
    res.status(200).json({
      success: true,
      data: { updatedCount },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  getPreferences = async (req: Request, res: Response): Promise<void> => {
    const preferences = await this.service.getPreferences(req.auth!.user._id);
    res.status(200).json({
      success: true,
      data: { preferences },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  updatePreferences = async (req: Request, res: Response): Promise<void> => {
    const preferences = await this.service.updatePreferences(
      req.auth!.user._id,
      req.body as UpdateNotificationPreferencesInput
    );
    res.status(200).json({
      success: true,
      data: { preferences },
      meta: { requestId: String(res.locals.requestId) }
    });
  };
}
