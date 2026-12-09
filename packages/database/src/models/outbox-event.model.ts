import mongoose, { Schema, type Document, type Model } from "mongoose";

export type OutboxEventStatus = "PENDING" | "PUBLISHED" | "FAILED";

export interface OutboxEventDocument extends Document {
  eventType: "humanization.queued";
  aggregateId: string;
  payload: {
    jobId: string;
    userId: string;
  };
  status: OutboxEventStatus;
  attempts: number;
  lastError: string | null;
  publishedAt: Date | null;
  nextAttemptAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const outboxEventSchema = new Schema<OutboxEventDocument>(
  {
    eventType: { type: String, enum: ["humanization.queued"], required: true },
    aggregateId: { type: String, required: true, maxlength: 128 },
    payload: {
      jobId: { type: String, required: true },
      userId: { type: String, required: true }
    },
    status: {
      type: String,
      enum: ["PENDING", "PUBLISHED", "FAILED"],
      required: true,
      default: "PENDING"
    },
    attempts: { type: Number, required: true, default: 0, min: 0 },
    lastError: { type: String, default: null, maxlength: 500 },
    publishedAt: { type: Date, default: null },
    nextAttemptAt: { type: Date, required: true, default: () => new Date() }
  },
  {
    timestamps: true,
    collection: "outboxEvents"
  }
);

outboxEventSchema.index({ eventType: 1, aggregateId: 1 }, { unique: true });
outboxEventSchema.index({ status: 1, nextAttemptAt: 1 });

export const OutboxEventModel: Model<OutboxEventDocument> =
  (mongoose.models.OutboxEvent as Model<OutboxEventDocument> | undefined) ??
  mongoose.model<OutboxEventDocument>("OutboxEvent", outboxEventSchema);
