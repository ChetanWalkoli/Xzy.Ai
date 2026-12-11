import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type {
  HumanizationStrength,
  HumanizationStyle,
  HumanizationTone,
  SavedDocumentDto
} from "@xzy/shared-types";

export interface SavedDocumentDoc extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  title: string;
  originalText: string;
  humanizedText: string;
  wordCount: number;
  tone: HumanizationTone;
  style: HumanizationStyle;
  strength: HumanizationStrength;
  sourceJobId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const documentSchema = new Schema<SavedDocumentDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    originalText: { type: String, required: true, maxlength: 50_000 },
    humanizedText: { type: String, required: true, maxlength: 100_000 },
    wordCount: { type: Number, required: true, min: 1 },
    tone: {
      type: String,
      enum: ["natural", "professional", "casual", "academic"],
      required: true,
      default: "natural"
    },
    style: {
      type: String,
      enum: ["balanced", "conversational", "concise"],
      required: true,
      default: "balanced"
    },
    strength: {
      type: String,
      enum: ["light", "medium", "strong"],
      required: true,
      default: "medium"
    },
    sourceJobId: { type: String, default: null, maxlength: 128 }
  },
  {
    timestamps: true,
    collection: "documents"
  }
);

documentSchema.index({ userId: 1, updatedAt: -1 });
documentSchema.index({ userId: 1, createdAt: -1 });

export function toSavedDocumentDto(doc: SavedDocumentDoc): SavedDocumentDto {
  return {
    id: doc._id.toString(),
    title: doc.title,
    originalText: doc.originalText,
    humanizedText: doc.humanizedText,
    wordCount: doc.wordCount,
    tone: doc.tone,
    style: doc.style,
    strength: doc.strength,
    sourceJobId: doc.sourceJobId,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString()
  };
}

export const DocumentModel: Model<SavedDocumentDoc> =
  (mongoose.models.SavedDocument as Model<SavedDocumentDoc> | undefined) ??
  mongoose.model<SavedDocumentDoc>("SavedDocument", documentSchema);
