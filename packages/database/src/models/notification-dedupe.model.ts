import { randomUUID } from "node:crypto";
import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { NotificationType } from "@xzy/shared-types";

export type NotificationDispatchChannel = "email" | "in_app";
export type NotificationDedupeStatus = "pending" | "dispatched";

export interface NotificationDedupeDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  type: NotificationType;
  channel: NotificationDispatchChannel;
  dedupeKey: string;
  status: NotificationDedupeStatus;
  claimToken: string;
  claimExpiresAt: Date | null;
  dispatchedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_CLAIM_LEASE_MS = 2 * 60 * 1000;

const notificationDedupeSchema = new Schema<NotificationDedupeDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: {
      type: String,
      enum: [
        "welcome",
        "payment_success",
        "payment_failed",
        "low_credits",
        "plan_expiring",
        "job_failed",
        "support_reply",
        "deletion_update"
      ],
      required: true
    },
    channel: {
      type: String,
      enum: ["email", "in_app"],
      required: true
    },
    dedupeKey: { type: String, required: true, maxlength: 180 },
    status: {
      type: String,
      enum: ["pending", "dispatched"],
      required: true,
      default: "pending"
    },
    claimToken: { type: String, required: true, maxlength: 80 },
    claimExpiresAt: { type: Date, default: null },
    dispatchedAt: { type: Date, default: null },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + THIRTY_DAYS_MS)
    },
    createdAt: { type: Date, required: true, default: () => new Date(), immutable: true }
  },
  {
    collection: "notificationDedupes"
  }
);

notificationDedupeSchema.index(
  { userId: 1, type: 1, channel: 1, dedupeKey: 1 },
  { unique: true }
);
notificationDedupeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const NotificationDedupeModel: Model<NotificationDedupeDocument> =
  (mongoose.models.NotificationDedupe as Model<NotificationDedupeDocument> | undefined) ??
  mongoose.model<NotificationDedupeDocument>("NotificationDedupe", notificationDedupeSchema);

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: number }).code === 11000
  );
}

export async function claimNotificationDispatch(params: {
  userId: Types.ObjectId;
  type: NotificationType;
  channel: NotificationDispatchChannel;
  dedupeKey: string;
  leaseMs?: number;
  now?: Date;
}): Promise<{ claimed: true; claimToken: string } | { claimed: false }> {
  const now = params.now ?? new Date();
  const leaseMs = Math.max(1_000, params.leaseMs ?? DEFAULT_CLAIM_LEASE_MS);
  const claimToken = randomUUID();
  const claimExpiresAt = new Date(now.getTime() + leaseMs);
  const expiresAt = new Date(now.getTime() + THIRTY_DAYS_MS);

  try {
    await NotificationDedupeModel.create({
      userId: params.userId,
      type: params.type,
      channel: params.channel,
      dedupeKey: params.dedupeKey,
      status: "pending",
      claimToken,
      claimExpiresAt,
      dispatchedAt: null,
      expiresAt,
      createdAt: now
    });
    return { claimed: true, claimToken };
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }
  }

  // If a prior worker crashed while holding a pending claim, reclaim once the lease has expired.
  const reclaimed = await NotificationDedupeModel.findOneAndUpdate(
    {
      userId: params.userId,
      type: params.type,
      channel: params.channel,
      dedupeKey: params.dedupeKey,
      status: "pending",
      claimExpiresAt: { $lte: now }
    },
    {
      $set: {
        claimToken,
        claimExpiresAt
      }
    },
    { new: true }
  );

  if (reclaimed) {
    return { claimed: true, claimToken };
  }
  return { claimed: false };
}

export async function markNotificationDispatched(params: {
  userId: Types.ObjectId;
  type: NotificationType;
  channel: NotificationDispatchChannel;
  dedupeKey: string;
  claimToken: string;
  now?: Date;
}): Promise<void> {
  await NotificationDedupeModel.updateOne(
    {
      userId: params.userId,
      type: params.type,
      channel: params.channel,
      dedupeKey: params.dedupeKey,
      claimToken: params.claimToken
    },
    {
      $set: {
        status: "dispatched",
        dispatchedAt: params.now ?? new Date(),
        claimExpiresAt: null
      }
    }
  );
}

export async function releaseNotificationClaim(params: {
  userId: Types.ObjectId;
  type: NotificationType;
  channel: NotificationDispatchChannel;
  dedupeKey: string;
  claimToken: string;
}): Promise<void> {
  await NotificationDedupeModel.deleteOne({
    userId: params.userId,
    type: params.type,
    channel: params.channel,
    dedupeKey: params.dedupeKey,
    status: "pending",
    claimToken: params.claimToken
  });
}
