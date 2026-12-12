import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { CreditGrantExportDto } from "@xzy/shared-types";

export type CreditGrantStatus = "ACTIVE" | "DEPLETED" | "EXPIRED";
export type CreditGrantSourceType = "PLAN_GRANT" | "PROMOTIONAL_GRANT" | "ADMIN_ADJUSTMENT";

export interface CreditGrantDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  walletId: Types.ObjectId;
  bucket: "plan" | "promo";
  sourceType: CreditGrantSourceType;
  referenceType: string;
  referenceId: string;
  idempotencyKey: string;
  initialAmount: number;
  remainingAmount: number;
  reservedAmount: number;
  consumedAmount: number;
  expiredAmount: number;
  expiresAt: Date | null;
  status: CreditGrantStatus;
  createdAt: Date;
  updatedAt: Date;
}

const creditGrantSchema = new Schema<CreditGrantDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    walletId: { type: Schema.Types.ObjectId, ref: "CreditWallet", required: true },
    bucket: { type: String, enum: ["plan", "promo"], required: true },
    sourceType: {
      type: String,
      enum: ["PLAN_GRANT", "PROMOTIONAL_GRANT", "ADMIN_ADJUSTMENT"],
      required: true
    },
    referenceType: { type: String, required: true, maxlength: 40 },
    referenceId: { type: String, required: true, maxlength: 128 },
    idempotencyKey: { type: String, required: true, maxlength: 160 },
    initialAmount: { type: Number, required: true, min: 1 },
    remainingAmount: { type: Number, required: true, min: 0 },
    reservedAmount: { type: Number, required: true, default: 0, min: 0 },
    consumedAmount: { type: Number, required: true, default: 0, min: 0 },
    expiredAmount: { type: Number, required: true, default: 0, min: 0 },
    expiresAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ["ACTIVE", "DEPLETED", "EXPIRED"],
      required: true,
      default: "ACTIVE"
    }
  },
  {
    timestamps: true,
    collection: "creditGrants"
  }
);

creditGrantSchema.index({ idempotencyKey: 1 }, { unique: true });
creditGrantSchema.index({ userId: 1, bucket: 1, status: 1, expiresAt: 1, createdAt: 1, _id: 1 });
creditGrantSchema.index({ status: 1, bucket: 1, expiresAt: 1 });

export function toCreditGrantExportDto(doc: CreditGrantDocument): CreditGrantExportDto {
  return {
    id: doc._id.toString(),
    bucket: doc.bucket,
    sourceType: doc.sourceType,
    referenceType: doc.referenceType,
    referenceId: doc.referenceId,
    initialAmount: doc.initialAmount,
    remainingAmount: doc.remainingAmount,
    reservedAmount: doc.reservedAmount,
    consumedAmount: doc.consumedAmount,
    expiredAmount: doc.expiredAmount,
    status: doc.status,
    expiresAt: doc.expiresAt ? doc.expiresAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString()
  };
}

export const CreditGrantModel: Model<CreditGrantDocument> =
  (mongoose.models.CreditGrant as Model<CreditGrantDocument> | undefined) ??
  mongoose.model<CreditGrantDocument>("CreditGrant", creditGrantSchema);
