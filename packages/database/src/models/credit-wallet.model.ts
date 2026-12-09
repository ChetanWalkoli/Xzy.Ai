import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { CreditWalletDto } from "@xzy/shared-types";

export interface CreditWalletDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  planCredits: number;
  planCreditsExpiresAt: Date | null;
  promoCredits: number;
  reservedPlanCredits: number;
  reservedPromoCredits: number;
  availableCredits: number;
  reservedCredits: number;
  lifetimeEarned: number;
  lifetimeConsumed: number;
  createdAt: Date;
  updatedAt: Date;
}

const creditWalletSchema = new Schema<CreditWalletDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    planCredits: { type: Number, required: true, default: 0, min: 0 },
    planCreditsExpiresAt: { type: Date, default: null },
    promoCredits: { type: Number, required: true, default: 0, min: 0 },
    reservedPlanCredits: { type: Number, required: true, default: 0, min: 0 },
    reservedPromoCredits: { type: Number, required: true, default: 0, min: 0 },
    availableCredits: { type: Number, required: true, default: 0, min: 0 },
    reservedCredits: { type: Number, required: true, default: 0, min: 0 },
    lifetimeEarned: { type: Number, required: true, default: 0, min: 0 },
    lifetimeConsumed: { type: Number, required: true, default: 0, min: 0 }
  },
  {
    timestamps: true,
    collection: "creditWallets"
  }
);

creditWalletSchema.index({ userId: 1 }, { unique: true });
creditWalletSchema.index({ planCreditsExpiresAt: 1 });

export function toCreditWalletDto(wallet: CreditWalletDocument): CreditWalletDto {
  return {
    id: wallet._id.toString(),
    userId: wallet.userId.toString(),
    availableCredits: wallet.availableCredits,
    reservedCredits: wallet.reservedCredits,
    planCredits: wallet.planCredits,
    planCreditsExpiresAt: wallet.planCreditsExpiresAt
      ? wallet.planCreditsExpiresAt.toISOString()
      : null,
    promoCredits: wallet.promoCredits,
    lifetimeEarned: wallet.lifetimeEarned,
    lifetimeConsumed: wallet.lifetimeConsumed,
    updatedAt: wallet.updatedAt.toISOString()
  };
}

export const CreditWalletModel: Model<CreditWalletDocument> =
  (mongoose.models.CreditWallet as Model<CreditWalletDocument> | undefined) ??
  mongoose.model<CreditWalletDocument>("CreditWallet", creditWalletSchema);
