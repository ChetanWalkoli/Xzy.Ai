import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { HumanizationResultDto } from "@xzy/shared-types";

export interface HumanizationResultDocument extends Omit<Document, "model"> {
  _id: Types.ObjectId;
  jobId: string;
  humanizationJobId: Types.ObjectId;
  userId: Types.ObjectId;
  humanizedText: string;
  outputWordCount: number;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  processingDurationMs: number;
  createdAt: Date;
}

const humanizationResultSchema = new Schema<HumanizationResultDocument>(
  {
    jobId: { type: String, required: true, maxlength: 128 },
    humanizationJobId: { type: Schema.Types.ObjectId, ref: "HumanizationJob", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    humanizedText: { type: String, required: true },
    outputWordCount: { type: Number, required: true, min: 1 },
    provider: { type: String, required: true, maxlength: 60 },
    model: { type: String, required: true, maxlength: 100 },
    inputTokens: { type: Number, required: true, default: 0, min: 0 },
    outputTokens: { type: Number, required: true, default: 0, min: 0 },
    processingDurationMs: { type: Number, required: true, min: 0 },
    createdAt: { type: Date, required: true, default: () => new Date(), immutable: true }
  },
  {
    collection: "humanizationResults"
  }
);

humanizationResultSchema.index({ jobId: 1 }, { unique: true });
humanizationResultSchema.index({ userId: 1, createdAt: -1 });

export function toHumanizationResultDto(
  result: HumanizationResultDocument,
  originalText: string,
  inputWordCount: number
): HumanizationResultDto {
  return {
    jobId: result.jobId,
    originalText,
    humanizedText: result.humanizedText,
    inputWordCount,
    outputWordCount: result.outputWordCount,
    provider: result.provider,
    model: result.model,
    processingDurationMs: result.processingDurationMs,
    createdAt: result.createdAt.toISOString()
  };
}

export const HumanizationResultModel: Model<HumanizationResultDocument> =
  (mongoose.models.HumanizationResult as Model<HumanizationResultDocument> | undefined) ??
  mongoose.model<HumanizationResultDocument>("HumanizationResult", humanizationResultSchema);
