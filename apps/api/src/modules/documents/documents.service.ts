import type { Types } from "mongoose";
import { DocumentModel, toSavedDocumentDto } from "@xzy/database";
import type { SavedDocumentDto } from "@xzy/shared-types";
import {
  countWords,
  type CreateDocumentInput,
  type DocumentListQuery,
  type UpdateDocumentInput
} from "@xzy/validation";
import { AppError } from "../../utils/errors.js";

export class DocumentsService {
  async createDocument(
    userId: Types.ObjectId,
    input: CreateDocumentInput
  ): Promise<SavedDocumentDto> {
    const wordCount = Math.max(1, countWords(input.humanizedText));
    const doc = await DocumentModel.create({
      userId,
      title: input.title,
      originalText: input.originalText,
      humanizedText: input.humanizedText,
      wordCount,
      tone: input.settings.tone,
      style: input.settings.style,
      strength: input.settings.strength,
      sourceJobId: input.sourceJobId ?? null
    });
    return toSavedDocumentDto(doc);
  }

  async listDocuments(
    userId: Types.ObjectId,
    query: DocumentListQuery
  ): Promise<{ documents: SavedDocumentDto[]; total: number }> {
    const filter: Record<string, unknown> = { userId };
    if (query.search) {
      const escaped = query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.title = new RegExp(escaped, "i");
    }

    const skip = (query.page - 1) * query.limit;
    const sortDir = query.sortOrder === "asc" ? 1 : -1;

    const [docs, total] = await Promise.all([
      DocumentModel.find(filter)
        .sort({ updatedAt: sortDir, _id: sortDir })
        .skip(skip)
        .limit(query.limit),
      DocumentModel.countDocuments(filter)
    ]);

    return { documents: docs.map(toSavedDocumentDto), total };
  }

  async getDocumentById(userId: Types.ObjectId, documentId: string): Promise<SavedDocumentDto> {
    const doc = await DocumentModel.findOne({ _id: documentId, userId });
    if (!doc) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found.");
    }
    return toSavedDocumentDto(doc);
  }

  async updateDocument(
    userId: Types.ObjectId,
    documentId: string,
    input: UpdateDocumentInput
  ): Promise<SavedDocumentDto> {
    const updates: Record<string, unknown> = {};
    if (input.title !== undefined) {
      updates.title = input.title;
    }
    if (input.humanizedText !== undefined) {
      updates.humanizedText = input.humanizedText;
      updates.wordCount = Math.max(1, countWords(input.humanizedText));
    }

    const updated = await DocumentModel.findOneAndUpdate(
      { _id: documentId, userId },
      { $set: updates },
      { new: true }
    );
    if (!updated) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found.");
    }
    return toSavedDocumentDto(updated);
  }

  async deleteDocument(userId: Types.ObjectId, documentId: string): Promise<void> {
    const deleted = await DocumentModel.findOneAndDelete({ _id: documentId, userId });
    if (!deleted) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found.");
    }
  }
}
