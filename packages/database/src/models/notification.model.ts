import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { NotificationDto, NotificationType } from "@xzy/shared-types";

export interface NotificationDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  actionUrl: string | null;
  isRead: boolean;
  readAt: Date | null;
  dedupeKey: string | null;
  expiresAt: Date;
  createdAt: Date;
}

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

const notificationSchema = new Schema<NotificationDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: {
      type: String,
      enum: [
        "welcome",
        "payment_success",
        "payment_failed",
        "low_credits",
        "plan_expiring",
        "job_failed",
        "support_reply",
        "deletion_update"
      ],
      required: true
    },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    message: { type: String, required: true, trim: true, maxlength: 500 },
    actionUrl: { type: String, default: null, maxlength: 256 },
    isRead: { type: Boolean, required: true, default: false },
    readAt: { type: Date, default: null },
    dedupeKey: { type: String, default: null, maxlength: 180 },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + NINETY_DAYS_MS)
    },
    createdAt: { type: Date, required: true, default: () => new Date(), immutable: true }
  },
  {
    collection: "notifications"
  }
);

notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index(
  { userId: 1, dedupeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { dedupeKey: { $type: "string" } }
  }
);
notificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export function toNotificationDto(doc: NotificationDocument): NotificationDto {
  return {
    id: doc._id.toString(),
    type: doc.type,
    title: doc.title,
    message: doc.message,
    actionUrl: doc.actionUrl,
    isRead: doc.isRead,
    readAt: doc.readAt ? doc.readAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString()
  };
}

export const NotificationModel: Model<NotificationDocument> =
  (mongoose.models.Notification as Model<NotificationDocument> | undefined) ??
  mongoose.model<NotificationDocument>("Notification", notificationSchema);
