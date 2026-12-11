import type { Request, Response } from "express";
import type { DashboardService } from "./dashboard.service.js";

export class DashboardController {
  constructor(private readonly service: DashboardService) {}

  getOverview = async (req: Request, res: Response): Promise<void> => {
    const overview = await this.service.getOverview(req.auth!.user._id);
    res.status(200).json({
      success: true,
      data: overview,
      meta: { requestId: String(res.locals.requestId) }
    });
  };
}
