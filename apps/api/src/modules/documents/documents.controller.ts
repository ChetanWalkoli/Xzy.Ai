import type { Request, Response } from "express";
import {
  documentListQuerySchema,
  type CreateDocumentInput,
  type UpdateDocumentInput
} from "@xzy/validation";
import { AppError } from "../../utils/errors.js";
import type { DocumentsService } from "./documents.service.js";

export class DocumentsController {
  constructor(private readonly service: DocumentsService) {}

  create = async (req: Request, res: Response): Promise<void> => {
    const document = await this.service.createDocument(
      req.auth!.user._id,
      req.body as CreateDocumentInput
    );
    res.status(201).json({
      success: true,
      data: { document },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  list = async (req: Request, res: Response): Promise<void> => {
    const parsed = documentListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid documents query.");
    }
    const { documents, total } = await this.service.listDocuments(
      req.auth!.user._id,
      parsed.data
    );
    res.status(200).json({
      success: true,
      data: { documents },
      meta: {
        requestId: String(res.locals.requestId),
        pagination: {
          page: parsed.data.page,
          limit: parsed.data.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / parsed.data.limit))
        }
      }
    });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const document = await this.service.getDocumentById(
      req.auth!.user._id,
      String(req.params.documentId)
    );
    res.status(200).json({
      success: true,
      data: { document },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const document = await this.service.updateDocument(
      req.auth!.user._id,
      String(req.params.documentId),
      req.body as UpdateDocumentInput
    );
    res.status(200).json({
      success: true,
      data: { document },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    await this.service.deleteDocument(req.auth!.user._id, String(req.params.documentId));
    res.status(200).json({
      success: true,
      data: { deleted: true },
      meta: { requestId: String(res.locals.requestId) }
    });
  };
}
