import mongoose, { Schema, type Document, type Model } from "mongoose";
import type { WebhookEventDto, WebhookProcessingStatus } from "@xzy/shared-types";

export type WebhookFailureType = "transient" | "permanent";

export interface WebhookEventDocument extends Document {
  provider: "razorpay";
  razorpayEventId: string;
  eventType: string;
  relatedOrderId: string | null;
  relatedPaymentId: string | null;
  processingStatus: WebhookProcessingStatus;
  attemptCount: number;
  processingOwner: string | null;
  leaseExpiresAt: Date | null;
  lastAttemptAt: Date | null;
  failureType: WebhookFailureType | null;
  failureReason: string | null;
  receivedAt: Date;
  processedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const webhookEventSchema = new Schema<WebhookEventDocument>(
  {
    provider: { type: String, enum: ["razorpay"], required: true, default: "razorpay" },
    razorpayEventId: { type: String, required: true, maxlength: 160 },
    eventType: { type: String, required: true, maxlength: 80 },
    relatedOrderId: { type: String, default: null, maxlength: 128 },
    relatedPaymentId: { type: String, default: null, maxlength: 128 },
    processingStatus: {
      type: String,
      enum: ["RECEIVED", "PROCESSED", "IGNORED", "FAILED"],
      required: true,
      default: "RECEIVED"
    },
    attemptCount: { type: Number, required: true, default: 1, min: 1 },
    processingOwner: { type: String, default: null, maxlength: 128 },
    leaseExpiresAt: { type: Date, default: null },
    lastAttemptAt: { type: Date, default: null },
    failureType: { type: String, enum: ["transient", "permanent"], default: null },
    failureReason: { type: String, default: null, maxlength: 500 },
    receivedAt: { type: Date, required: true, default: () => new Date() },
    processedAt: { type: Date, default: null }
  },
  {
    timestamps: true,
    collection: "webhookEvents"
  }
);

webhookEventSchema.index({ provider: 1, razorpayEventId: 1 }, { unique: true });
webhookEventSchema.index({ processingStatus: 1, receivedAt: -1 });
webhookEventSchema.index({ processingStatus: 1, leaseExpiresAt: 1 });
webhookEventSchema.index({ relatedOrderId: 1 });
webhookEventSchema.index({ relatedPaymentId: 1 });

export function toWebhookEventDto(doc: WebhookEventDocument): WebhookEventDto {
  return {
    id: doc._id.toString(),
    razorpayEventId: doc.razorpayEventId,
    eventType: doc.eventType,
    relatedOrderId: doc.relatedOrderId,
    relatedPaymentId: doc.relatedPaymentId,
    processingStatus: doc.processingStatus,
    failureReason: doc.failureReason,
    receivedAt: doc.receivedAt.toISOString(),
    processedAt: doc.processedAt ? doc.processedAt.toISOString() : null
  };
}

export const WebhookEventModel: Model<WebhookEventDocument> =
  (mongoose.models.WebhookEvent as Model<WebhookEventDocument> | undefined) ??
  mongoose.model<WebhookEventDocument>("WebhookEvent", webhookEventSchema);
