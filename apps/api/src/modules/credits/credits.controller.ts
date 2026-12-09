import type { Request, Response } from "express";
import { creditHistoryQuerySchema, type AdminCreditAdjustInput } from "@xzy/validation";
import { AppError } from "../../utils/errors.js";
import type { CreditsService } from "./credits.service.js";

export class CreditsController {
  constructor(private readonly creditsService: CreditsService) {}

  getWallet = async (req: Request, res: Response): Promise<void> => {
    const wallet = await this.creditsService.getWallet(req.auth!.user._id);
    res.status(200).json({
      success: true,
      data: { wallet },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  getHistory = async (req: Request, res: Response): Promise<void> => {
    const parsed = creditHistoryQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid credit history query parameters.",
        parsed.error.issues.map((i) => ({ field: i.path.join(".") || undefined, message: i.message }))
      );
    }

    const { entries, total } = await this.creditsService.getCreditHistory(
      req.auth!.user._id,
      parsed.data
    );
    const totalPages = Math.max(1, Math.ceil(total / parsed.data.limit));

    res.status(200).json({
      success: true,
      data: { entries },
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

  getSummary = async (req: Request, res: Response): Promise<void> => {
    const summary = await this.creditsService.getCreditSummary(req.auth!.user._id);
    res.status(200).json({
      success: true,
      data: summary,
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  adjustAdmin = async (req: Request, res: Response): Promise<void> => {
    const wallet = await this.creditsService.adjustCreditsAdmin(
      req.auth!.user._id,
      req.body as AdminCreditAdjustInput,
      req.ip ?? null
    );
    res.status(200).json({
      success: true,
      data: { wallet },
      meta: { requestId: String(res.locals.requestId) }
    });
  };
}
