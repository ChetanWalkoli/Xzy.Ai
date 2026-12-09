import type { Request, Response } from "express";
import {
  humanizationHistoryQuerySchema,
  type SubmitHumanizationInput
} from "@xzy/validation";
import { AppError } from "../../utils/errors.js";
import type { HumanizationsService } from "./humanizations.service.js";

export class HumanizationsController {
  constructor(private readonly service: HumanizationsService) {}

  submit = async (req: Request, res: Response): Promise<void> => {
    const headerKey = req.header("idempotency-key");
    const job = await this.service.submit(
      req.auth!.user,
      req.body as SubmitHumanizationInput,
      headerKey
    );

    res.status(202).json({
      success: true,
      data: { job },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  getStatus = async (req: Request, res: Response): Promise<void> => {
    const job = await this.service.getJobStatus(req.auth!.user._id, String(req.params.jobId));
    res.status(200).json({
      success: true,
      data: { job },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  getResult = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.getJobResult(req.auth!.user._id, String(req.params.jobId));
    res.status(200).json({
      success: true,
      data: { result },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  cancel = async (req: Request, res: Response): Promise<void> => {
    const job = await this.service.cancelJob(req.auth!.user._id, String(req.params.jobId));
    res.status(200).json({
      success: true,
      data: { job },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  listHistory = async (req: Request, res: Response): Promise<void> => {
    const parsed = humanizationHistoryQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid history query parameters.",
        parsed.error.issues.map((i) => ({ field: i.path.join(".") || undefined, message: i.message }))
      );
    }

    const { items, total } = await this.service.listHistory(req.auth!.user._id, parsed.data);
    const totalPages = Math.max(1, Math.ceil(total / parsed.data.limit));

    res.status(200).json({
      success: true,
      data: { items },
      meta: {
        requestId: String(res.locals.requestId),
        pagination: {
          page: parsed.data.page,
          limit: parsed.data.limit,
          total,
          totalPages
        }
      }
    });
  };
}
