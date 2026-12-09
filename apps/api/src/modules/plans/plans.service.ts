import type { ClientSession, Types } from "mongoose";
import {
  AuditLogModel,
  PlanModel,
  UserPlanModel,
  toPlanDto,
  toUserPlanDto,
  withMongoTransaction
} from "@xzy/database";
import type { PlanDto, UserPlanDto } from "@xzy/shared-types";
import type { CreatePlanInput, UpdatePlanInput } from "@xzy/validation";
import { AppError } from "../../utils/errors.js";
import type { CreditsService } from "../credits/credits.service.js";

export class PlansService {
  constructor(private readonly creditsService: CreditsService) {}

  async listPublicPlans(): Promise<PlanDto[]> {
    const plans = await PlanModel.find({ isActive: true, isPublic: true }).sort({
      sortOrder: 1,
      priceInPaise: 1
    });
    return plans.map(toPlanDto);
  }

  async getPublicPlanBySlug(slug: string): Promise<PlanDto> {
    const plan = await PlanModel.findOne({ slug, isActive: true, isPublic: true });
    if (!plan) {
      throw new AppError(404, "PLAN_NOT_FOUND", "Plan not found.");
    }
    return toPlanDto(plan);
  }

  async listAllPlansAdmin(): Promise<PlanDto[]> {
    const plans = await PlanModel.find({}).sort({ sortOrder: 1, createdAt: 1 });
    return plans.map(toPlanDto);
  }

  async createPlan(
    adminId: Types.ObjectId,
    input: CreatePlanInput,
    ipAddress: string | null
  ): Promise<PlanDto> {
    const existing = await PlanModel.findOne({ slug: input.slug }).lean();
    if (existing) {
      throw new AppError(409, "PLAN_SLUG_EXISTS", "A plan with this slug already exists.");
    }

    const plan = await withMongoTransaction(async (session) => {
      const [created] = await PlanModel.create([input], { session });

      await AuditLogModel.create(
        [
          {
            actorId: adminId,
            actorRole: "admin",
            action: "admin.plan.create",
            targetType: "plan",
            targetId: created!._id.toString(),
            reason: "Created subscription plan",
            metadata: { slug: created!.slug, priceInPaise: created!.priceInPaise, credits: created!.credits },
            ipAddress
          }
        ],
        { session }
      );

      return created!;
    });

    return toPlanDto(plan);
  }

  async updatePlan(
    adminId: Types.ObjectId,
    planId: string,
    input: UpdatePlanInput,
    ipAddress: string | null
  ): Promise<PlanDto> {
    const plan = await withMongoTransaction(async (session) => {
      const updated = await PlanModel.findByIdAndUpdate(
        planId,
        { $set: input },
        { new: true, runValidators: true, session }
      );

      if (!updated) {
        throw new AppError(404, "PLAN_NOT_FOUND", "Plan not found.");
      }

      await AuditLogModel.create(
        [
          {
            actorId: adminId,
            actorRole: "admin",
            action: "admin.plan.update",
            targetType: "plan",
            targetId: updated._id.toString(),
            reason: "Updated subscription plan",
            metadata: input as Record<string, unknown>,
            ipAddress
          }
        ],
        { session }
      );

      return updated;
    });

    return toPlanDto(plan);
  }

  async getCurrentUserPlan(
    userId: Types.ObjectId | string
  ): Promise<{ activePlan: UserPlanDto | null; plan: PlanDto | null }> {
    const now = new Date();
    let userPlan = await UserPlanModel.findOne({ userId, status: "active" });

    if (userPlan && userPlan.expiresAt && userPlan.expiresAt <= now) {
      await UserPlanModel.updateOne(
        { _id: userPlan._id, status: "active" },
        { $set: { status: "expired" } }
      );
      userPlan = null;
    }

    if (!userPlan) {
      return { activePlan: null, plan: null };
    }

    const plan = await PlanModel.findById(userPlan.planId);
    return {
      activePlan: toUserPlanDto(userPlan),
      plan: plan ? toPlanDto(plan) : null
    };
  }

  /**
   * Activates the free plan for a user inside an atomic transaction.
   * Prevents farming by allowing only one free-plan grant per user.
   */
  async activateFreePlan(
    userId: Types.ObjectId | string,
    source: "registration" | "free_activation" = "free_activation"
  ): Promise<UserPlanDto> {
    return withMongoTransaction(async (session) => {
      const freePlan = await PlanModel.findOne({ slug: "free", isActive: true }).session(session);
      if (!freePlan) {
        throw new AppError(404, "FREE_PLAN_UNAVAILABLE", "Free plan is not configured.");
      }
      if (freePlan.priceInPaise !== 0) {
        throw new AppError(400, "INVALID_FREE_PLAN", "Configured free plan has a non-zero price.");
      }

      const activePlan = await UserPlanModel.findOne({ userId, status: "active" }).session(session);
      if (activePlan) {
        throw new AppError(409, "PLAN_ALREADY_ACTIVE", "User already has an active plan.");
      }

      const priorFree = await UserPlanModel.exists({ userId, planSlug: "free" }).session(session);
      if (priorFree) {
        throw new AppError(
          409,
          "FREE_PLAN_ALREADY_USED",
          "Free plan initial allocation has already been claimed."
        );
      }

      const now = new Date();
      const expiresAt =
        freePlan.durationDays > 0
          ? new Date(now.getTime() + freePlan.durationDays * 24 * 60 * 60 * 1000)
          : null;

      const [created] = await UserPlanModel.create(
        [
          {
            userId,
            planId: freePlan._id,
            planSlug: freePlan.slug,
            planName: freePlan.name,
            status: "active",
            startsAt: now,
            expiresAt,
            activatedAt: now,
            source
          }
        ],
        { session }
      );

      if (freePlan.credits > 0) {
        await this.creditsService.grantCredits(
          userId,
          freePlan.credits,
          {
            bucket: "plan",
            type: "PLAN_GRANT",
            referenceType: "plan",
            referenceId: freePlan._id.toString(),
            description: `Initial ${freePlan.name} plan credit allocation`,
            expiresAt
          },
          `free-plan-grant:${userId.toString()}`,
          session
        );
      }

      return toUserPlanDto(created!);
    });
  }

  /**
   * Prepared internal hook for Phase 5 Razorpay verified payment fulfillment.
   * Never exposed directly to frontend clients.
   */
  async activatePaidPlanFromPayment(
    params: {
      userId: Types.ObjectId | string;
      planId: string;
      paymentId: string;
    },
    externalSession?: ClientSession
  ): Promise<UserPlanDto> {
    const run = async (session: ClientSession): Promise<UserPlanDto> => {
      const plan = await PlanModel.findOne({ _id: params.planId, isActive: true }).session(session);
      if (!plan) {
        throw new AppError(404, "PLAN_NOT_FOUND", "Paid plan not found or inactive.");
      }

      const now = new Date();
      await UserPlanModel.updateMany(
        { userId: params.userId, status: "active" },
        { $set: { status: "superseded" } },
        { session }
      );

      const duration = plan.durationDays > 0 ? plan.durationDays : 30;
      const expiresAt = new Date(now.getTime() + duration * 24 * 60 * 60 * 1000);

      const [created] = await UserPlanModel.create(
        [
          {
            userId: params.userId,
            planId: plan._id,
            planSlug: plan.slug,
            planName: plan.name,
            status: "active",
            startsAt: now,
            expiresAt,
            activatedAt: now,
            source: "payment",
            metadata: { paymentId: params.paymentId }
          }
        ],
        { session }
      );

      if (plan.credits > 0) {
        await this.creditsService.grantCredits(
          params.userId,
          plan.credits,
          {
            bucket: "plan",
            type: "PLAN_GRANT",
            referenceType: "payment",
            referenceId: params.paymentId,
            description: `${plan.name} plan credit allocation`,
            expiresAt
          },
          `paid-plan-grant:${params.paymentId}`,
          session
        );
      }

      return toUserPlanDto(created!);
    };

    return externalSession ? run(externalSession) : withMongoTransaction(run);
  }

  async expireOutdatedPlans(): Promise<number> {
    const result = await UserPlanModel.updateMany(
      { status: "active", expiresAt: { $lte: new Date() } },
      { $set: { status: "expired" } }
    );
    return result.modifiedCount;
  }
}
