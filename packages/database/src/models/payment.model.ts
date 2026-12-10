import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type {
  PaymentDto,
  PaymentFulfillmentStatus,
  PaymentPlanSnapshot,
  PaymentStatus
} from "@xzy/shared-types";

export interface PaymentDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  planId: Types.ObjectId;
  internalOrderId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  amountInPaise: number;
  currency: string;
  status: PaymentStatus;
  fulfillmentStatus: PaymentFulfillmentStatus;
  checkoutSignatureVerified: boolean;
  refundedAmountInPaise: number;
  refundIds: string[];
  planSnapshot: PaymentPlanSnapshot;
  paymentCapturedAt: Date | null;
  planActivatedAt: Date | null;
  failureCode: string | null;
  failureDescription: string | null;
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const planSnapshotSchema = new Schema<PaymentPlanSnapshot>(
  {
    slug: { type: String, required: true },
    name: { type: String, required: true },
    priceInPaise: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true },
    credits: { type: Number, required: true, min: 0 },
    durationDays: { type: Number, required: true, min: 0 }
  },
  { _id: false }
);

const paymentSchema = new Schema<PaymentDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    planId: { type: Schema.Types.ObjectId, ref: "Plan", required: true },
    internalOrderId: { type: String, required: true, maxlength: 128 },
    razorpayOrderId: { type: String, required: true, maxlength: 128 },
    razorpayPaymentId: { type: String, default: null, maxlength: 128 },
    amountInPaise: { type: Number, required: true, min: 1 },
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    status: {
      type: String,
      enum: [
        "CREATED",
        "ORDER_CREATED",
        "PENDING",
        "AUTHORIZED",
        "CAPTURED",
        "FAILED",
        "EXPIRED",
        "CANCELLED",
        "REFUNDED",
        "PARTIALLY_REFUNDED"
      ],
      required: true,
      default: "CREATED"
    },
    fulfillmentStatus: {
      type: String,
      enum: ["NOT_STARTED", "PROCESSING", "FULFILLED", "FAILED"],
      required: true,
      default: "NOT_STARTED"
    },
    checkoutSignatureVerified: { type: Boolean, required: true, default: false },
    refundedAmountInPaise: { type: Number, required: true, default: 0, min: 0 },
    refundIds: { type: [String], default: [] },
    planSnapshot: { type: planSnapshotSchema, required: true },
    paymentCapturedAt: { type: Date, default: null },
    planActivatedAt: { type: Date, default: null },
    failureCode: { type: String, default: null, maxlength: 80 },
    failureDescription: { type: String, default: null, maxlength: 500 },
    idempotencyKey: { type: String, required: true, maxlength: 160 }
  },
  {
    timestamps: true,
    collection: "payments"
  }
);

paymentSchema.index({ internalOrderId: 1 }, { unique: true });
paymentSchema.index({ razorpayOrderId: 1 }, { unique: true });
paymentSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
paymentSchema.index(
  { razorpayPaymentId: 1 },
  { unique: true, partialFilterExpression: { razorpayPaymentId: { $type: "string" } } }
);
paymentSchema.index({ userId: 1, createdAt: -1 });
paymentSchema.index({ status: 1, createdAt: -1 });

export function toPaymentDto(payment: PaymentDocument): PaymentDto {
  return {
    id: payment._id.toString(),
    internalOrderId: payment.internalOrderId,
    razorpayOrderId: payment.razorpayOrderId,
    razorpayPaymentId: payment.razorpayPaymentId,
    amountInPaise: payment.amountInPaise,
    currency: payment.currency,
    status: payment.status,
    fulfillmentStatus: payment.fulfillmentStatus ?? "NOT_STARTED",
    checkoutSignatureVerified: payment.checkoutSignatureVerified,
    refundedAmountInPaise: payment.refundedAmountInPaise,
    planSnapshot: {
      slug: payment.planSnapshot.slug,
      name: payment.planSnapshot.name,
      priceInPaise: payment.planSnapshot.priceInPaise,
      currency: payment.planSnapshot.currency,
      credits: payment.planSnapshot.credits,
      durationDays: payment.planSnapshot.durationDays
    },
    paymentCapturedAt: payment.paymentCapturedAt ? payment.paymentCapturedAt.toISOString() : null,
    planActivatedAt: payment.planActivatedAt ? payment.planActivatedAt.toISOString() : null,
    failureCode: payment.failureCode,
    failureDescription: payment.failureDescription,
    createdAt: payment.createdAt.toISOString(),
    updatedAt: payment.updatedAt.toISOString()
  };
}

export const PaymentModel: Model<PaymentDocument> =
  (mongoose.models.Payment as Model<PaymentDocument> | undefined) ??
  mongoose.model<PaymentDocument>("Payment", paymentSchema);
