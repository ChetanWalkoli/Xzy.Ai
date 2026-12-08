import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { SessionDto } from "@xzy/shared-types";

export interface SessionDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tokenHash: string;
  userAgent: string;
  ipAddress: string;
  deviceLabel: string | null;
  mfaVerifiedAt: Date | null;
  expiresAt: Date;
  revokedAt: Date | null;
  lastActiveAt: Date;
  createdAt: Date;
}

const sessionSchema = new Schema<SessionDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    tokenHash: { type: String, required: true, select: false },
    userAgent: { type: String, required: true, default: "unknown", maxlength: 512 },
    ipAddress: { type: String, required: true, default: "unknown", maxlength: 64 },
    deviceLabel: { type: String, default: null, maxlength: 120 },
    mfaVerifiedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    lastActiveAt: { type: Date, required: true, default: () => new Date() },
    createdAt: { type: Date, required: true, default: () => new Date() }
  },
  {
    collection: "sessions"
  }
);

sessionSchema.index({ tokenHash: 1 }, { unique: true });
sessionSchema.index({ userId: 1, revokedAt: 1, expiresAt: 1 });
// MongoDB TTL monitor purges expired sessions asynchronously (~60s interval);
// application auth middleware also explicitly checks expiresAt > now.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export function toSessionDto(session: SessionDocument, currentSessionId?: string): SessionDto {
  return {
    id: session._id.toString(),
    userAgent: session.userAgent,
    ipAddress: session.ipAddress,
    deviceLabel: session.deviceLabel,
    lastActiveAt: session.lastActiveAt.toISOString(),
    expiresAt: session.expiresAt.toISOString(),
    createdAt: session.createdAt.toISOString(),
    isCurrent: currentSessionId === session._id.toString()
  };
}

export const SessionModel: Model<SessionDocument> =
  (mongoose.models.Session as Model<SessionDocument> | undefined) ??
  mongoose.model<SessionDocument>("Session", sessionSchema);
