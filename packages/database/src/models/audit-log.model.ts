import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface AuditLogDocument extends Document {
  _id: Types.ObjectId;
  actorId: Types.ObjectId | null;
  actorRole: "user" | "admin" | "system";
  action: string;
  targetType: string;
  targetId: string;
  reason: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: Date;
}

const auditLogSchema = new Schema<AuditLogDocument>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    actorRole: { type: String, enum: ["user", "admin", "system"], required: true },
    action: { type: String, required: true, maxlength: 120 },
    targetType: { type: String, required: true, maxlength: 60 },
    targetId: { type: String, required: true, maxlength: 128 },
    reason: { type: String, default: null, maxlength: 500 },
    metadata: { type: Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: null, maxlength: 64 },
    createdAt: { type: Date, required: true, default: () => new Date(), immutable: true }
  },
  {
    collection: "auditLogs"
  }
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ actorId: 1, createdAt: -1 });
auditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

export const AuditLogModel: Model<AuditLogDocument> =
  (mongoose.models.AuditLog as Model<AuditLogDocument> | undefined) ??
  mongoose.model<AuditLogDocument>("AuditLog", auditLogSchema);
