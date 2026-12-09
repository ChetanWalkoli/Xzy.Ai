import type { Request, Response } from "express";
import type { CreatePlanInput, UpdatePlanInput } from "@xzy/validation";
import type { PlansService } from "./plans.service.js";

export class PlansController {
  constructor(
    private readonly plansService: PlansService,
    private readonly isPaymentsConfigured: () => boolean = () => false
  ) {}

  private sendSuccess<T>(res: Response, status: number, data: T): void {
    res.status(status).json({
      success: true,
      data,
      meta: { requestId: String(res.locals.requestId) }
    });
  }

  listPublic = async (_req: Request, res: Response): Promise<void> => {
    const plans = await this.plansService.listPublicPlans();
    this.sendSuccess(res, 200, { plans, paymentsConfigured: this.isPaymentsConfigured() });
  };

  getBySlug = async (req: Request, res: Response): Promise<void> => {
    const plan = await this.plansService.getPublicPlanBySlug(String(req.params.slug));
    this.sendSuccess(res, 200, { plan });
  };

  getCurrentBillingPlan = async (req: Request, res: Response): Promise<void> => {
    const data = await this.plansService.getCurrentUserPlan(req.auth!.user._id);
    this.sendSuccess(res, 200, data);
  };

  activateFreePlan = async (req: Request, res: Response): Promise<void> => {
    const activePlan = await this.plansService.activateFreePlan(
      req.auth!.user._id,
      "free_activation"
    );
    this.sendSuccess(res, 200, { activePlan });
  };

  listAllAdmin = async (_req: Request, res: Response): Promise<void> => {
    const plans = await this.plansService.listAllPlansAdmin();
    this.sendSuccess(res, 200, { plans });
  };

  createAdmin = async (req: Request, res: Response): Promise<void> => {
    const plan = await this.plansService.createPlan(
      req.auth!.user._id,
      req.body as CreatePlanInput,
      req.ip ?? null
    );
    this.sendSuccess(res, 201, { plan });
  };

  updateAdmin = async (req: Request, res: Response): Promise<void> => {
    const plan = await this.plansService.updatePlan(
      req.auth!.user._id,
      String(req.params.planId),
      req.body as UpdatePlanInput,
      req.ip ?? null
    );
    this.sendSuccess(res, 200, { plan });
  };
}
