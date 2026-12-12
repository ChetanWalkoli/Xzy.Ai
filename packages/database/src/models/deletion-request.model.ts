import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type {
  DeletionRequestDto,
  DeletionRequestStatus,
  DeletionRequestSummaryDto
} from "@xzy/shared-types";

export interface DeletionRequestDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  status: DeletionRequestStatus;
  reason: string | null;
  scheduledFor: Date;
  processingStartedAt: Date | null;
  leaseExpiresAt: Date | null;
  processingOwner: string | null;
  attemptCount: number;
  lastError: string | null;
  confirmationEmailEnqueuedAt: Date | null;
  completedAt: Date | null;
  summary: DeletionRequestSummaryDto | null;
  createdAt: Date;
  updatedAt: Date;
}

const deletionSummarySchema = new Schema<DeletionRequestSummaryDto>(
  {
    documentsDeleted: { type: Number, required: true, min: 0 },
    sessionsRevoked: { type: Number, required: true, min: 0 },
    jobsScrubbed: { type: Number, required: true, min: 0 },
    resultsDeleted: { type: Number, required: true, min: 0 },
    notificationsDeleted: { type: Number, required: true, min: 0 },
    supportMessagesRedacted: { type: Number, required: true, min: 0 },
    reservationsRefunded: { type: Number, required: true, min: 0 }
  },
  { _id: false }
);

const deletionRequestSchema = new Schema<DeletionRequestDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    status: {
      type: String,
      enum: ["requested", "processing", "completed", "cancelled"],
      required: true,
      default: "requested"
    },
    reason: { type: String, default: null, trim: true, maxlength: 500 },
    scheduledFor: { type: Date, required: true, default: () => new Date() },
    processingStartedAt: { type: Date, default: null },
    leaseExpiresAt: { type: Date, default: null },
    processingOwner: { type: String, default: null, maxlength: 128 },
    attemptCount: { type: Number, required: true, default: 0, min: 0 },
    lastError: { type: String, default: null, maxlength: 500 },
    confirmationEmailEnqueuedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    summary: { type: deletionSummarySchema, default: null }
  },
  {
    timestamps: true,
    collection: "deletionRequests"
  }
);

deletionRequestSchema.index({ userId: 1, status: 1 });
deletionRequestSchema.index({ status: 1, scheduledFor: 1 });
deletionRequestSchema.index({ status: 1, leaseExpiresAt: 1 });
deletionRequestSchema.index(
  { userId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ["requested", "processing"] } }
  }
);

export function toDeletionRequestDto(doc: DeletionRequestDocument): DeletionRequestDto {
  return {
    id: doc._id.toString(),
    userId: doc.userId.toString(),
    status: doc.status,
    reason: doc.reason,
    scheduledFor: doc.scheduledFor.toISOString(),
    completedAt: doc.completedAt ? doc.completedAt.toISOString() : null,
    summary: doc.summary
      ? {
          documentsDeleted: doc.summary.documentsDeleted,
          sessionsRevoked: doc.summary.sessionsRevoked,
          jobsScrubbed: doc.summary.jobsScrubbed,
          resultsDeleted: doc.summary.resultsDeleted,
          notificationsDeleted: doc.summary.notificationsDeleted,
          supportMessagesRedacted: doc.summary.supportMessagesRedacted,
          reservationsRefunded: doc.summary.reservationsRefunded
        }
      : null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString()
  };
}

export const DeletionRequestModel: Model<DeletionRequestDocument> =
  (mongoose.models.DeletionRequest as Model<DeletionRequestDocument> | undefined) ??
  mongoose.model<DeletionRequestDocument>("DeletionRequest", deletionRequestSchema);
