import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type {
  HumanizationJobDto,
  HumanizationJobStatus,
  HumanizationSettings
} from "@xzy/shared-types";

export interface HumanizationJobDocument extends Omit<Document, "model"> {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  jobId: string;
  idempotencyKey: string;
  status: HumanizationJobStatus;
  inputText: string;
  inputWordCount: number;
  creditsRequired: number;
  creditReservationId: Types.ObjectId;
  settings: HumanizationSettings;
  provider: string | null;
  model: string | null;
  attemptCount: number;
  progress: number;
  cancelRequested: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  failedAt: Date | null;
  cancelledAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const humanizationSettingsSchema = new Schema<HumanizationSettings>(
  {
    tone: {
      type: String,
      enum: ["natural", "professional", "casual", "academic"],
      required: true,
      default: "natural"
    },
    style: {
      type: String,
      enum: ["balanced", "conversational", "concise"],
      required: true,
      default: "balanced"
    },
    strength: {
      type: String,
      enum: ["light", "medium", "strong"],
      required: true,
      default: "medium"
    }
  },
  { _id: false }
);

const humanizationJobSchema = new Schema<HumanizationJobDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    jobId: { type: String, required: true, maxlength: 128 },
    idempotencyKey: { type: String, required: true, maxlength: 160 },
    status: {
      type: String,
      enum: ["PENDING", "QUEUED", "PROCESSING", "COMPLETED", "FAILED", "CANCELLED"],
      required: true,
      default: "PENDING"
    },
    inputText: { type: String, required: true },
    inputWordCount: { type: Number, required: true, min: 1 },
    creditsRequired: { type: Number, required: true, min: 1 },
    creditReservationId: { type: Schema.Types.ObjectId, ref: "CreditReservation", required: true },
    settings: { type: humanizationSettingsSchema, required: true },
    provider: { type: String, default: null, maxlength: 60 },
    model: { type: String, default: null, maxlength: 100 },
    attemptCount: { type: Number, required: true, default: 0, min: 0 },
    progress: { type: Number, required: true, default: 0, min: 0, max: 100 },
    cancelRequested: { type: Boolean, required: true, default: false },
    errorCode: { type: String, default: null, maxlength: 80 },
    errorMessage: { type: String, default: null, maxlength: 500 },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null }
  },
  {
    timestamps: true,
    collection: "humanizationJobs"
  }
);

humanizationJobSchema.index({ jobId: 1 }, { unique: true });
humanizationJobSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
humanizationJobSchema.index({ userId: 1, createdAt: -1 });
humanizationJobSchema.index({ userId: 1, status: 1, createdAt: -1 });
humanizationJobSchema.index({ createdAt: -1 });
humanizationJobSchema.index({ status: 1, createdAt: -1 });
humanizationJobSchema.index({ status: 1, createdAt: 1 });
humanizationJobSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: "date" } } }
);

export function toHumanizationJobDto(job: HumanizationJobDocument): HumanizationJobDto {
  return {
    jobId: job.jobId,
    status: job.status,
    progress: job.progress,
    inputWordCount: job.inputWordCount,
    creditsRequired: job.creditsRequired,
    settings: {
      tone: job.settings.tone,
      style: job.settings.style,
      strength: job.settings.strength
    },
    provider: job.provider,
    model: job.model,
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt ? job.startedAt.toISOString() : null,
    completedAt: job.completedAt ? job.completedAt.toISOString() : null,
    failedAt: job.failedAt ? job.failedAt.toISOString() : null,
    cancelledAt: job.cancelledAt ? job.cancelledAt.toISOString() : null
  };
}

export const HumanizationJobModel: Model<HumanizationJobDocument> =
  (mongoose.models.HumanizationJob as Model<HumanizationJobDocument> | undefined) ??
  mongoose.model<HumanizationJobDocument>("HumanizationJob", humanizationJobSchema);
