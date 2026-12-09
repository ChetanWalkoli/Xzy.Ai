import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PlanBillingInterval, PlanDto } from "@xzy/shared-types";

export interface PlanDocument extends Document {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  description: string;
  priceInPaise: number;
  currency: string;
  billingInterval: PlanBillingInterval;
  durationDays: number;
  credits: number;
  wordLimit: number;
  maxCustomInstructionChars: number;
  maxDocumentVersions: number;
  features: string[];
  isActive: boolean;
  isPublic: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const planSchema = new Schema<PlanDocument>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 40 },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    priceInPaise: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, default: "INR", uppercase: true, maxlength: 3 },
    billingInterval: {
      type: String,
      enum: ["none", "one_time_30d", "monthly"],
      required: true,
      default: "one_time_30d"
    },
    durationDays: { type: Number, required: true, min: 0 },
    credits: { type: Number, required: true, min: 0 },
    wordLimit: { type: Number, required: true, min: 50 },
    maxCustomInstructionChars: { type: Number, required: true, default: 150, min: 0 },
    maxDocumentVersions: { type: Number, required: true, default: 5, min: 1 },
    features: { type: [String], default: [] },
    isActive: { type: Boolean, required: true, default: true },
    isPublic: { type: Boolean, required: true, default: true },
    sortOrder: { type: Number, required: true, default: 0 }
  },
  {
    timestamps: true,
    collection: "plans"
  }
);

planSchema.index({ slug: 1 }, { unique: true });
planSchema.index({ isActive: 1, isPublic: 1, sortOrder: 1 });

export function toPlanDto(plan: PlanDocument): PlanDto {
  return {
    id: plan._id.toString(),
    name: plan.name,
    slug: plan.slug,
    description: plan.description,
    priceInPaise: plan.priceInPaise,
    currency: plan.currency,
    billingInterval: plan.billingInterval,
    durationDays: plan.durationDays,
    credits: plan.credits,
    wordLimit: plan.wordLimit,
    maxCustomInstructionChars: plan.maxCustomInstructionChars,
    maxDocumentVersions: plan.maxDocumentVersions,
    features: plan.features,
    isActive: plan.isActive,
    isPublic: plan.isPublic,
    sortOrder: plan.sortOrder,
    createdAt: plan.createdAt.toISOString(),
    updatedAt: plan.updatedAt.toISOString()
  };
}

export const PlanModel: Model<PlanDocument> =
  (mongoose.models.Plan as Model<PlanDocument> | undefined) ??
  mongoose.model<PlanDocument>("Plan", planSchema);
