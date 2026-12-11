import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { SupportMessageDto } from "@xzy/shared-types";

export interface SupportMessageDocument extends Document {
  _id: Types.ObjectId;
  ticketId: Types.ObjectId;
  senderId: Types.ObjectId;
  senderRole: "user" | "admin";
  body: string;
  isInternalNote: boolean;
  createdAt: Date;
}

const supportMessageSchema = new Schema<SupportMessageDocument>(
  {
    ticketId: { type: Schema.Types.ObjectId, ref: "SupportTicket", required: true },
    senderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    senderRole: { type: String, enum: ["user", "admin"], required: true },
    body: { type: String, required: true, trim: true, minlength: 1, maxlength: 5000 },
    isInternalNote: { type: Boolean, required: true, default: false },
    createdAt: { type: Date, required: true, default: () => new Date(), immutable: true }
  },
  {
    collection: "supportMessages"
  }
);

supportMessageSchema.index({ ticketId: 1, createdAt: 1 });

export function toSupportMessageDto(doc: SupportMessageDocument): SupportMessageDto {
  return {
    id: doc._id.toString(),
    ticketId: doc.ticketId.toString(),
    senderId: doc.senderId.toString(),
    senderRole: doc.senderRole,
    body: doc.body,
    isInternalNote: doc.isInternalNote,
    createdAt: doc.createdAt.toISOString()
  };
}

export const SupportMessageModel: Model<SupportMessageDocument> =
  (mongoose.models.SupportMessage as Model<SupportMessageDocument> | undefined) ??
  mongoose.model<SupportMessageDocument>("SupportMessage", supportMessageSchema);
