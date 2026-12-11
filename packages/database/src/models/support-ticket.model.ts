import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type {
  SupportTicketCategory,
  SupportTicketDto,
  SupportTicketPriority,
  SupportTicketStatus
} from "@xzy/shared-types";

export interface SupportTicketDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  ticketNumber: string;
  category: SupportTicketCategory;
  subject: string;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  assignedAdminId: Types.ObjectId | null;
  lastMessageAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const supportTicketSchema = new Schema<SupportTicketDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    ticketNumber: { type: String, required: true, maxlength: 32 },
    category: {
      type: String,
      enum: ["account", "payment", "subscription", "credits", "humanizer", "technical", "other"],
      required: true
    },
    subject: { type: String, required: true, trim: true, minlength: 3, maxlength: 200 },
    status: {
      type: String,
      enum: ["open", "in_progress", "waiting_for_user", "resolved", "closed"],
      required: true,
      default: "open"
    },
    priority: {
      type: String,
      enum: ["low", "normal", "high"],
      required: true,
      default: "normal"
    },
    assignedAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    lastMessageAt: { type: Date, required: true, default: () => new Date() }
  },
  {
    timestamps: true,
    collection: "supportTickets"
  }
);

supportTicketSchema.index({ ticketNumber: 1 }, { unique: true });
supportTicketSchema.index({ userId: 1, createdAt: -1 });
supportTicketSchema.index({ status: 1, updatedAt: -1 });
supportTicketSchema.index({ category: 1, updatedAt: -1 });

export function toSupportTicketDto(
  doc: SupportTicketDocument,
  userEmail?: string | null
): SupportTicketDto {
  return {
    id: doc._id.toString(),
    userId: doc.userId.toString(),
    ...(userEmail !== undefined ? { userEmail } : {}),
    ticketNumber: doc.ticketNumber,
    category: doc.category,
    subject: doc.subject,
    status: doc.status,
    priority: doc.priority,
    assignedAdminId: doc.assignedAdminId ? doc.assignedAdminId.toString() : null,
    lastMessageAt: doc.lastMessageAt.toISOString(),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString()
  };
}

export const SupportTicketModel: Model<SupportTicketDocument> =
  (mongoose.models.SupportTicket as Model<SupportTicketDocument> | undefined) ??
  mongoose.model<SupportTicketDocument>("SupportTicket", supportTicketSchema);
