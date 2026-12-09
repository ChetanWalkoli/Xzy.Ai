import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { CreditBucket, CreditLedgerEntryDto, CreditTransactionType } from "@xzy/shared-types";

export interface CreditLedgerDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  walletId: Types.ObjectId;
  type: CreditTransactionType;
  bucket: CreditBucket;
  amount: number;
  balanceAfter: number;
  referenceType: string;
  referenceId: string;
  idempotencyKey: string;
  actorId: Types.ObjectId | null;
  description: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

const creditLedgerSchema = new Schema<CreditLedgerDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    walletId: { type: Schema.Types.ObjectId, ref: "CreditWallet", required: true },
    type: {
      type: String,
      enum: [
        "PLAN_GRANT",
        "PROMOTIONAL_GRANT",
        "RESERVATION",
        "CONSUMPTION",
        "REFUND",
        "EXPIRATION",
        "ADMIN_ADJUSTMENT"
      ],
      required: true
    },
    bucket: {
      type: String,
      enum: ["plan", "promo", "mixed"],
      required: true
    },
    amount: { type: Number, required: true },
    balanceAfter: { type: Number, required: true, min: 0 },
    referenceType: { type: String, required: true, maxlength: 40 },
    referenceId: { type: String, required: true, maxlength: 128 },
    idempotencyKey: { type: String, required: true, maxlength: 160 },
    actorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    description: { type: String, required: true, maxlength: 500 },
    metadata: { type: Schema.Types.Mixed, default: {} },
    createdAt: { type: Date, required: true, default: () => new Date(), immutable: true }
  },
  {
    collection: "creditTransactions"
  }
);

creditLedgerSchema.index({ idempotencyKey: 1 }, { unique: true });
creditLedgerSchema.index({ userId: 1, createdAt: -1 });
creditLedgerSchema.index({ referenceType: 1, referenceId: 1 });

export function toCreditLedgerEntryDto(entry: CreditLedgerDocument): CreditLedgerEntryDto {
  return {
    id: entry._id.toString(),
    type: entry.type,
    bucket: entry.bucket,
    amount: entry.amount,
    balanceAfter: entry.balanceAfter,
    referenceType: entry.referenceType,
    referenceId: entry.referenceId,
    description: entry.description,
    createdAt: entry.createdAt.toISOString()
  };
}

export const CreditLedgerModel: Model<CreditLedgerDocument> =
  (mongoose.models.CreditLedger as Model<CreditLedgerDocument> | undefined) ??
  mongoose.model<CreditLedgerDocument>("CreditLedger", creditLedgerSchema);
