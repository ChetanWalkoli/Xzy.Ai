import type { Types } from "mongoose";
import {
  type CreditsService,
  DocumentModel,
  HumanizationJobModel,
  PaymentModel,
  UserPlanModel,
  toHumanizationJobDto,
  toPaymentDto,
  toUserPlanDto
} from "@xzy/database";
import type { DashboardOverviewDto } from "@xzy/shared-types";

export class DashboardService {
  constructor(private readonly creditsService: CreditsService) {}

  async getOverview(userId: Types.ObjectId): Promise<DashboardOverviewDto> {
    const [
      wallet,
      activePlanDoc,
      totalJobs,
      completedJobs,
      totalDocuments,
      wordsAgg,
      recentJobDocs,
      recentPaymentDocs
    ] = await Promise.all([
      this.creditsService.getWallet(userId),
      UserPlanModel.findOne({ userId, status: "active" }),
      HumanizationJobModel.countDocuments({ userId }),
      HumanizationJobModel.countDocuments({ userId, status: "COMPLETED" }),
      DocumentModel.countDocuments({ userId }),
      HumanizationJobModel.aggregate<{ totalWords: number }>([
        { $match: { userId, status: "COMPLETED" } },
        { $group: { _id: null, totalWords: { $sum: "$inputWordCount" } } }
      ]),
      HumanizationJobModel.find({ userId }).sort({ createdAt: -1 }).limit(5),
      PaymentModel.find({ userId }).sort({ createdAt: -1 }).limit(5)
    ]);

    return {
      wallet,
      activePlan: activePlanDoc ? toUserPlanDto(activePlanDoc) : null,
      stats: {
        totalJobs,
        completedJobs,
        totalDocuments,
        totalWordsHumanized: wordsAgg[0]?.totalWords ?? 0
      },
      recentJobs: recentJobDocs.map(toHumanizationJobDto),
      recentPayments: recentPaymentDocs.map(toPaymentDto)
    };
  }
}
