import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { UserPlanDto, UserPlanSource, UserPlanStatus } from "@xzy/shared-types";

export interface UserPlanDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  planId: Types.ObjectId;
  planSlug: string;
  planName: string;
  status: UserPlanStatus;
  startsAt: Date;
  expiresAt: Date | null;
  activatedAt: Date;
  source: UserPlanSource;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const userPlanSchema = new Schema<UserPlanDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    planId: { type: Schema.Types.ObjectId, ref: "Plan", required: true },
    planSlug: { type: String, required: true },
    planName: { type: String, required: true },
    status: {
      type: String,
      enum: ["active", "expired", "superseded", "cancelled"],
      required: true,
      default: "active"
    },
    startsAt: { type: Date, required: true },
    expiresAt: { type: Date, default: null },
    activatedAt: { type: Date, required: true },
    source: {
      type: String,
      enum: ["registration", "free_activation", "payment", "admin"],
      required: true
    },
    metadata: { type: Schema.Types.Mixed, default: {} }
  },
  {
    timestamps: true,
    collection: "userPlans"
  }
);

userPlanSchema.index({ userId: 1, createdAt: -1 });
userPlanSchema.index({ status: 1, expiresAt: 1 });
// Enforce at most one active plan per user at the database level
userPlanSchema.index(
  { userId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "active" }
  }
);

export function toUserPlanDto(doc: UserPlanDocument): UserPlanDto {
  return {
    id: doc._id.toString(),
    userId: doc.userId.toString(),
    planId: doc.planId.toString(),
    planSlug: doc.planSlug,
    planName: doc.planName,
    status: doc.status,
    startsAt: doc.startsAt.toISOString(),
    expiresAt: doc.expiresAt ? doc.expiresAt.toISOString() : null,
    activatedAt: doc.activatedAt.toISOString(),
    source: doc.source
  };
}

export const UserPlanModel: Model<UserPlanDocument> =
  (mongoose.models.UserPlan as Model<UserPlanDocument> | undefined) ??
  mongoose.model<UserPlanDocument>("UserPlan", userPlanSchema);
