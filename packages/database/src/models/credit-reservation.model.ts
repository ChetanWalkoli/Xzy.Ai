import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { CreditReservationDto, CreditReservationStatus } from "@xzy/shared-types";

export interface CreditReservationAllocation {
  grantId: Types.ObjectId;
  amount: number;
  bucket: "plan" | "promo";
}

export interface CreditReservationDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  walletId: Types.ObjectId;
  amount: number;
  reservedFromPlan: number;
  reservedFromPromo: number;
  allocations: CreditReservationAllocation[];
  status: CreditReservationStatus;
  referenceType: string;
  referenceId: string;
  idempotencyKey: string;
  reservedAt: Date;
  finalizedAt: Date | null;
  refundedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const creditReservationSchema = new Schema<CreditReservationDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    walletId: { type: Schema.Types.ObjectId, ref: "CreditWallet", required: true },
    amount: { type: Number, required: true, min: 1 },
    reservedFromPlan: { type: Number, required: true, default: 0, min: 0 },
    reservedFromPromo: { type: Number, required: true, default: 0, min: 0 },
    allocations: {
      type: [
        {
          grantId: { type: Schema.Types.ObjectId, ref: "CreditGrant", required: true },
          amount: { type: Number, required: true, min: 1 },
          bucket: { type: String, enum: ["plan", "promo"], required: true }
        }
      ],
      default: []
    },
    status: {
      type: String,
      enum: ["RESERVED", "FINALIZED", "REFUNDED", "EXPIRED"],
      required: true,
      default: "RESERVED"
    },
    referenceType: { type: String, required: true, maxlength: 40 },
    referenceId: { type: String, required: true, maxlength: 128 },
    idempotencyKey: { type: String, required: true, maxlength: 160 },
    reservedAt: { type: Date, required: true, default: () => new Date() },
    finalizedAt: { type: Date, default: null },
    refundedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true }
  },
  {
    timestamps: true,
    collection: "creditReservations"
  }
);

creditReservationSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
creditReservationSchema.index({ userId: 1, status: 1, createdAt: -1 });
creditReservationSchema.index({ status: 1, expiresAt: 1 });

export function toCreditReservationDto(doc: CreditReservationDocument): CreditReservationDto {
  return {
    id: doc._id.toString(),
    userId: doc.userId.toString(),
    amount: doc.amount,
    status: doc.status,
    referenceType: doc.referenceType,
    referenceId: doc.referenceId,
    reservedAt: doc.reservedAt.toISOString(),
    finalizedAt: doc.finalizedAt ? doc.finalizedAt.toISOString() : null,
    expiresAt: doc.expiresAt.toISOString()
  };
}

export const CreditReservationModel: Model<CreditReservationDocument> =
  (mongoose.models.CreditReservation as Model<CreditReservationDocument> | undefined) ??
  mongoose.model<CreditReservationDocument>("CreditReservation", creditReservationSchema);
