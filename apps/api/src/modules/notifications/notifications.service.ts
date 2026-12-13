import {
  NotificationModel,
  Types,
  UserModel,
  claimNotificationDispatch,
  markNotificationDispatched,
  releaseNotificationClaim
} from "@xzy/database";
import type { EmailJobPayload, PlanExpiryReminderPayload } from "@xzy/queues";
import type {
  NotificationDto,
  NotificationPreferencesDto,
  NotificationType
} from "@xzy/shared-types";
import type {
  NotificationListQuery,
  UpdateNotificationPreferencesInput
} from "@xzy/validation";
import { toNotificationDto } from "@xzy/database";
import { AppError } from "../../utils/errors.js";

export interface EmitNotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  actionUrl?: string | null;
  dedupeKey?: string | null;
  emailSubject?: string;
  emailSummary?: string;
  preferenceCategory: "product" | "billing" | "mandatory";
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: number }).code === 11000
  );
}

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

export class NotificationsService {
  constructor(
    private readonly enqueueEmail: (payload: EmailJobPayload) => Promise<void>,
    private readonly enqueuePlanExpiry?: (
      payload: PlanExpiryReminderPayload,
      delayMs: number
    ) => Promise<void>
  ) {}

  async emitNotification(input: EmitNotificationInput): Promise<boolean> {
    if (!Types.ObjectId.isValid(input.userId)) return false;

    const user = await UserModel.findById(input.userId).select(
      "name email status notificationPreferences"
    );
    if (!user || user.status !== "active") return false;

    const prefs = user.notificationPreferences ?? {
      emailProduct: true,
      emailBilling: true,
      inAppAll: true
    };

    const allowInApp = input.preferenceCategory === "mandatory" || prefs.inAppAll;
    let inserted = false;

    if (allowInApp) {
      try {
        await NotificationModel.create({
          userId: user._id,
          type: input.type,
          title: input.title,
          message: input.message,
          actionUrl: input.actionUrl ?? null,
          dedupeKey: input.dedupeKey ?? null
        });
        inserted = true;
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          return false;
        }
        throw err;
      }
    }

    const emailAllowed =
      input.preferenceCategory === "mandatory"
        ? true
        : input.preferenceCategory === "billing"
          ? prefs.emailBilling
          : prefs.emailProduct;

    let dispatchedEmail = false;
    if (
      emailAllowed &&
      user.email &&
      input.emailSubject &&
      input.type !== "welcome" &&
      input.type !== "deletion_update"
    ) {
      if (input.dedupeKey) {
        const claim = await claimNotificationDispatch({
          userId: user._id,
          type: input.type,
          channel: "email",
          dedupeKey: input.dedupeKey
        });
        if (claim.claimed) {
          try {
            await this.enqueueEmail({
              type: input.type,
              to: user.email,
              recipientName: user.name,
              subject: input.emailSubject,
              eventSummary: input.emailSummary ?? input.message,
              idempotencyKey: `notif-email-${input.dedupeKey}`
            });
            await markNotificationDispatched({
              userId: user._id,
              type: input.type,
              channel: "email",
              dedupeKey: input.dedupeKey,
              claimToken: claim.claimToken
            });
            dispatchedEmail = true;
          } catch (err) {
            await releaseNotificationClaim({
              userId: user._id,
              type: input.type,
              channel: "email",
              dedupeKey: input.dedupeKey,
              claimToken: claim.claimToken
            }).catch(() => undefined);
            throw err;
          }
        }
      } else {
        await this.enqueueEmail({
          type: input.type,
          to: user.email,
          recipientName: user.name,
          subject: input.emailSubject,
          eventSummary: input.emailSummary ?? input.message,
          idempotencyKey: `notif-email-${input.type}-${user._id.toString()}-${Date.now()}`
        });
        dispatchedEmail = true;
      }
    }

    return inserted || dispatchedEmail;
  }

  async schedulePlanExpiryReminder(params: {
    userId: string;
    userPlanId: string;
    expiresAt: Date | null;
  }): Promise<void> {
    if (!this.enqueuePlanExpiry || !params.expiresAt) return;
    const reminderAtMs = params.expiresAt.getTime() - THREE_DAYS_MS;
    const delayMs = reminderAtMs - Date.now();
    if (delayMs <= 0) {
      return;
    }
    await this.enqueuePlanExpiry(
      {
        userId: params.userId,
        userPlanId: params.userPlanId,
        expectedExpiresAtIso: params.expiresAt.toISOString()
      },
      delayMs
    );
  }

  async listNotifications(
    userId: Types.ObjectId,
    query: NotificationListQuery
  ): Promise<{ notifications: NotificationDto[]; unreadCount: number; total: number }> {
    const filter: Record<string, unknown> = { userId };
    if (query.unreadOnly) {
      filter.isRead = false;
    }

    const skip = (query.page - 1) * query.limit;
    const [docs, total, unreadCount] = await Promise.all([
      NotificationModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(query.limit),
      NotificationModel.countDocuments(filter),
      NotificationModel.countDocuments({ userId, isRead: false })
    ]);

    return {
      notifications: docs.map(toNotificationDto),
      unreadCount,
      total
    };
  }

  async markAsRead(userId: Types.ObjectId, notificationId: string): Promise<NotificationDto> {
    if (!Types.ObjectId.isValid(notificationId)) {
      throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found.");
    }
    const now = new Date();
    const doc = await NotificationModel.findOneAndUpdate(
      { _id: notificationId, userId },
      [
        {
          $set: {
            isRead: true,
            readAt: { $ifNull: ["$readAt", now] }
          }
        }
      ],
      { returnDocument: "after", updatePipeline: true }
    );
    if (!doc) {
      throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found.");
    }
    return toNotificationDto(doc);
  }

  async markAllAsRead(userId: Types.ObjectId): Promise<number> {
    const now = new Date();
    const res = await NotificationModel.updateMany(
      { userId, isRead: false },
      { $set: { isRead: true, readAt: now } }
    );
    return res.modifiedCount;
  }

  async getPreferences(userId: Types.ObjectId): Promise<NotificationPreferencesDto> {
    const user = await UserModel.findById(userId).select("notificationPreferences");
    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    }
    return {
      emailProduct: user.notificationPreferences?.emailProduct ?? true,
      emailBilling: user.notificationPreferences?.emailBilling ?? true,
      inAppAll: user.notificationPreferences?.inAppAll ?? true
    };
  }

  async updatePreferences(
    userId: Types.ObjectId,
    input: UpdateNotificationPreferencesInput
  ): Promise<NotificationPreferencesDto> {
    const updates: Record<string, boolean> = {};
    if (input.emailProduct !== undefined) {
      updates["notificationPreferences.emailProduct"] = input.emailProduct;
    }
    if (input.emailBilling !== undefined) {
      updates["notificationPreferences.emailBilling"] = input.emailBilling;
    }
    if (input.inAppAll !== undefined) {
      updates["notificationPreferences.inAppAll"] = input.inAppAll;
    }

    const updated = await UserModel.findByIdAndUpdate(
      userId,
      { $set: updates },
      { returnDocument: "after" }
    ).select("notificationPreferences");

    if (!updated) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    }

    return {
      emailProduct: updated.notificationPreferences?.emailProduct ?? true,
      emailBilling: updated.notificationPreferences?.emailBilling ?? true,
      inAppAll: updated.notificationPreferences?.inAppAll ?? true
    };
  }
}
