import {
  AuditLogModel,
  CreditLedgerModel,
  CreditReservationModel,
  CreditWalletModel,
  HumanizationJobModel,
  HumanizationResultModel,
  PaymentModel,
  SessionModel,
  Types,
  UserModel,
  UserPlanModel,
  WebhookEventModel,
  toAuthUserDto,
  toCreditWalletDto,
  toHumanizationJobDto,
  toPaymentDto,
  toUserPlanDto,
  withMongoTransaction
} from "@xzy/database";
import type {
  AdminAnalyticsDto,
  AdminAnalyticsPointDto,
  AdminJobItemDto,
  AdminOverviewDto,
  AdminRevenueByCurrencyDto,
  AdminUserDetailDto,
  AdminUserListItemDto,
  AuditLogDto
} from "@xzy/shared-types";
import type {
  AdminAnalyticsQuery,
  AdminAuditLogsQuery,
  AdminJobsQuery,
  AdminUpdateUserStatusInput,
  AdminUsersQuery
} from "@xzy/validation";
import { AppError } from "../../utils/errors.js";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseDateBound(raw: string | undefined, bound: "start" | "end"): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T${bound === "start" ? "00:00:00.000" : "23:59:59.999"}Z`);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(400, "VALIDATION_ERROR", `Invalid date parameter: ${trimmed}`);
  }
  return parsed;
}

function getDateFormat(granularity: "day" | "week" | "month"): string {
  if (granularity === "week") return "%G-W%V";
  if (granularity === "month") return "%Y-%m";
  return "%Y-%m-%d";
}

export class AdminService {
  async getOverview(): Promise<AdminOverviewDto> {
    const now = new Date();

    const [
      userAgg,
      planAgg,
      paymentByCurrencyAgg,
      paymentStatusAgg,
      walletAgg,
      expiredAgg,
      jobAgg,
      resultAgg,
      failedWebhooksCount,
      staleActiveReservationsCount
    ] = await Promise.all([
      UserModel.aggregate<{
        total: number;
        active: number;
        suspended: number;
        verified: number;
        admins: number;
      }>([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            active: { $sum: { $cond: [{ $eq: ["$status", "active"] }, 1, 0] } },
            suspended: { $sum: { $cond: [{ $eq: ["$status", "suspended"] }, 1, 0] } },
            verified: { $sum: { $cond: [{ $ne: ["$emailVerifiedAt", null] }, 1, 0] } },
            admins: { $sum: { $cond: [{ $eq: ["$role", "admin"] }, 1, 0] } }
          }
        }
      ]),
      UserPlanModel.aggregate<{
        activeUserPlans: number;
        activePaidPlans: number;
        activeFreePlans: number;
      }>([
        { $match: { status: "active" } },
        {
          $lookup: {
            from: "plans",
            localField: "planId",
            foreignField: "_id",
            as: "plan"
          }
        },
        { $unwind: { path: "$plan", preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: null,
            activeUserPlans: { $sum: 1 },
            activePaidPlans: {
              $sum: { $cond: [{ $gt: [{ $ifNull: ["$plan.priceInPaise", 0] }, 0] }, 1, 0] }
            },
            activeFreePlans: {
              $sum: { $cond: [{ $lte: [{ $ifNull: ["$plan.priceInPaise", 0] }, 0] }, 1, 0] }
            }
          }
        }
      ]),
      PaymentModel.aggregate<{
        _id: string;
        grossCapturedInMinorUnits: number;
        fulfilledInMinorUnits: number;
        refundedInMinorUnits: number;
        capturedCount: number;
        fulfilledCount: number;
        refundCount: number;
      }>([
        { $match: { status: { $in: ["CAPTURED", "REFUNDED", "PARTIALLY_REFUNDED"] } } },
        {
          $group: {
            _id: "$currency",
            grossCapturedInMinorUnits: { $sum: "$amountInPaise" },
            fulfilledInMinorUnits: {
              $sum: { $cond: [{ $eq: ["$fulfillmentStatus", "FULFILLED"] }, "$amountInPaise", 0] }
            },
            refundedInMinorUnits: { $sum: "$refundedAmountInPaise" },
            capturedCount: { $sum: 1 },
            fulfilledCount: {
              $sum: { $cond: [{ $eq: ["$fulfillmentStatus", "FULFILLED"] }, 1, 0] }
            },
            refundCount: { $sum: { $cond: [{ $gt: ["$refundedAmountInPaise", 0] }, 1, 0] } }
          }
        },
        { $sort: { _id: 1 } }
      ]),
      PaymentModel.aggregate<{
        pendingOrAuthorizedCount: number;
        failedCount: number;
      }>([
        {
          $group: {
            _id: null,
            pendingOrAuthorizedCount: {
              $sum: {
                $cond: [
                  { $in: ["$status", ["CREATED", "ORDER_CREATED", "PENDING", "AUTHORIZED"]] },
                  1,
                  0
                ]
              }
            },
            failedCount: { $sum: { $cond: [{ $eq: ["$status", "FAILED"] }, 1, 0] } }
          }
        }
      ]),
      CreditWalletModel.aggregate<{
        availablePlanCredits: number;
        availablePromoCredits: number;
        reservedCredits: number;
        lifetimeConsumed: number;
      }>([
        {
          $group: {
            _id: null,
            availablePlanCredits: { $sum: "$planCredits" },
            availablePromoCredits: { $sum: "$promoCredits" },
            reservedCredits: { $sum: "$reservedCredits" },
            lifetimeConsumed: { $sum: "$lifetimeConsumed" }
          }
        }
      ]),
      CreditLedgerModel.aggregate<{ expiredCredits: number }>([
        { $match: { type: "EXPIRATION" } },
        { $group: { _id: null, expiredCredits: { $sum: { $abs: "$amount" } } } }
      ]),
      HumanizationJobModel.aggregate<{
        total: number;
        completed: number;
        failed: number;
        queuedOrProcessing: number;
      }>([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            completed: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $eq: ["$status", "FAILED"] }, 1, 0] } },
            queuedOrProcessing: {
              $sum: {
                $cond: [{ $in: ["$status", ["PENDING", "QUEUED", "PROCESSING"]] }, 1, 0]
              }
            }
          }
        }
      ]),
      HumanizationResultModel.aggregate<{
        totalInputTokens: number;
        totalOutputTokens: number;
        avgProcessingDurationMs: number | null;
      }>([
        {
          $group: {
            _id: null,
            totalInputTokens: { $sum: "$inputTokens" },
            totalOutputTokens: { $sum: "$outputTokens" },
            avgProcessingDurationMs: { $avg: "$processingDurationMs" }
          }
        }
      ]),
      WebhookEventModel.countDocuments({ processingStatus: "FAILED" }),
      CreditReservationModel.countDocuments({ status: "RESERVED", expiresAt: { $lte: now } })
    ]);

    const users = userAgg[0] ?? { total: 0, active: 0, suspended: 0, verified: 0, admins: 0 };
    const plans = planAgg[0] ?? { activeUserPlans: 0, activePaidPlans: 0, activeFreePlans: 0 };
    const paymentStatus = paymentStatusAgg[0] ?? { pendingOrAuthorizedCount: 0, failedCount: 0 };
    const wallet = walletAgg[0] ?? {
      availablePlanCredits: 0,
      availablePromoCredits: 0,
      reservedCredits: 0,
      lifetimeConsumed: 0
    };
    const expiredCredits = expiredAgg[0]?.expiredCredits ?? 0;
    const jobs = jobAgg[0] ?? { total: 0, completed: 0, failed: 0, queuedOrProcessing: 0 };
    const results = resultAgg[0] ?? {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      avgProcessingDurationMs: null
    };

    const terminalJobs = jobs.completed + jobs.failed;
    const failureRatePercent =
      terminalJobs > 0 ? Math.round((jobs.failed / terminalJobs) * 10000) / 100 : 0;

    const byCurrency: AdminRevenueByCurrencyDto[] = paymentByCurrencyAgg.map((row) => ({
      currency: row._id,
      grossCapturedInMinorUnits: row.grossCapturedInMinorUnits,
      fulfilledInMinorUnits: row.fulfilledInMinorUnits,
      refundedInMinorUnits: row.refundedInMinorUnits,
      netInMinorUnits: Math.max(0, row.grossCapturedInMinorUnits - row.refundedInMinorUnits),
      capturedCount: row.capturedCount,
      fulfilledCount: row.fulfilledCount,
      refundCount: row.refundCount
    }));

    return {
      users,
      plans,
      payments: {
        byCurrency,
        pendingOrAuthorizedCount: paymentStatus.pendingOrAuthorizedCount,
        failedCount: paymentStatus.failedCount
      },
      credits: {
        ...wallet,
        expiredCredits
      },
      jobs: {
        ...jobs,
        failureRatePercent,
        totalInputTokens: results.totalInputTokens,
        totalOutputTokens: results.totalOutputTokens,
        avgProcessingDurationMs:
          results.avgProcessingDurationMs !== null
            ? Math.round(results.avgProcessingDurationMs)
            : null
      },
      aiCost: {
        available: false,
        note: "Monetary AI cost is unavailable because no authoritative provider pricing rate table is configured."
      },
      operational: {
        failedWebhooksCount,
        staleActiveReservationsCount
      }
    };
  }

  async getAnalytics(query: AdminAnalyticsQuery): Promise<AdminAnalyticsDto> {
    const now = new Date();
    const defaultTo = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999)
    );
    const defaultFrom = new Date(defaultTo.getTime() - 29 * 24 * 60 * 60 * 1000);
    defaultFrom.setUTCHours(0, 0, 0, 0);

    const fromDate = parseDateBound(query.from, "start") ?? defaultFrom;
    const toDate = parseDateBound(query.to, "end") ?? defaultTo;

    if (fromDate > toDate) {
      throw new AppError(400, "VALIDATION_ERROR", "'from' date must be before or equal to 'to' date.");
    }

    const maxSpanMs = 366 * 24 * 60 * 60 * 1000;
    if (toDate.getTime() - fromDate.getTime() > maxSpanMs) {
      throw new AppError(400, "VALIDATION_ERROR", "Analytics date range cannot exceed 366 days.");
    }

    const format = getDateFormat(query.granularity);

    const [userSeries, paymentSeries, jobSeries, ledgerSeries] = await Promise.all([
      UserModel.aggregate<{ _id: string; count: number }>([
        { $match: { createdAt: { $gte: fromDate, $lte: toDate } } },
        {
          $group: {
            _id: { $dateToString: { format, date: "$createdAt", timezone: "UTC" } },
            count: { $sum: 1 }
          }
        }
      ]),
      PaymentModel.aggregate<{
        _id: string;
        capturedCount: number;
        fulfilledCount: number;
        grossInMinorUnits: number;
        refundedInMinorUnits: number;
      }>([
        {
          $match: {
            createdAt: { $gte: fromDate, $lte: toDate },
            status: { $in: ["CAPTURED", "REFUNDED", "PARTIALLY_REFUNDED"] }
          }
        },
        {
          $group: {
            _id: { $dateToString: { format, date: "$createdAt", timezone: "UTC" } },
            capturedCount: { $sum: 1 },
            fulfilledCount: {
              $sum: { $cond: [{ $eq: ["$fulfillmentStatus", "FULFILLED"] }, 1, 0] }
            },
            grossInMinorUnits: { $sum: "$amountInPaise" },
            refundedInMinorUnits: { $sum: "$refundedAmountInPaise" }
          }
        }
      ]),
      HumanizationJobModel.aggregate<{
        _id: string;
        jobsTotal: number;
        jobsCompleted: number;
        jobsFailed: number;
      }>([
        { $match: { createdAt: { $gte: fromDate, $lte: toDate } } },
        {
          $group: {
            _id: { $dateToString: { format, date: "$createdAt", timezone: "UTC" } },
            jobsTotal: { $sum: 1 },
            jobsCompleted: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } },
            jobsFailed: { $sum: { $cond: [{ $eq: ["$status", "FAILED"] }, 1, 0] } }
          }
        }
      ]),
      CreditLedgerModel.aggregate<{
        _id: string;
        creditsConsumed: number;
        creditsExpired: number;
      }>([
        {
          $match: {
            createdAt: { $gte: fromDate, $lte: toDate },
            type: { $in: ["CONSUMPTION", "EXPIRATION"] }
          }
        },
        {
          $group: {
            _id: { $dateToString: { format, date: "$createdAt", timezone: "UTC" } },
            creditsConsumed: {
              $sum: { $cond: [{ $eq: ["$type", "CONSUMPTION"] }, { $abs: "$amount" }, 0] }
            },
            creditsExpired: {
              $sum: { $cond: [{ $eq: ["$type", "EXPIRATION"] }, { $abs: "$amount" }, 0] }
            }
          }
        }
      ])
    ]);

    const buckets = new Map<string, AdminAnalyticsPointDto>();
    const ensureBucket = (period: string): AdminAnalyticsPointDto => {
      let existing = buckets.get(period);
      if (!existing) {
        existing = {
          period,
          newUsers: 0,
          capturedPaymentsCount: 0,
          fulfilledPaymentsCount: 0,
          grossCapturedInMinorUnits: 0,
          refundedInMinorUnits: 0,
          netRevenueInMinorUnits: 0,
          jobsTotal: 0,
          jobsCompleted: 0,
          jobsFailed: 0,
          creditsConsumed: 0,
          creditsExpired: 0
        };
        buckets.set(period, existing);
      }
      return existing;
    };

    for (const row of userSeries) {
      ensureBucket(row._id).newUsers = row.count;
    }
    for (const row of paymentSeries) {
      const bucket = ensureBucket(row._id);
      bucket.capturedPaymentsCount = row.capturedCount;
      bucket.fulfilledPaymentsCount = row.fulfilledCount;
      bucket.grossCapturedInMinorUnits = row.grossInMinorUnits;
      bucket.refundedInMinorUnits = row.refundedInMinorUnits;
      bucket.netRevenueInMinorUnits = Math.max(0, row.grossInMinorUnits - row.refundedInMinorUnits);
    }
    for (const row of jobSeries) {
      const bucket = ensureBucket(row._id);
      bucket.jobsTotal = row.jobsTotal;
      bucket.jobsCompleted = row.jobsCompleted;
      bucket.jobsFailed = row.jobsFailed;
    }
    for (const row of ledgerSeries) {
      const bucket = ensureBucket(row._id);
      bucket.creditsConsumed = row.creditsConsumed;
      bucket.creditsExpired = row.creditsExpired;
    }

    const series = Array.from(buckets.values()).sort((a, b) => a.period.localeCompare(b.period));

    return {
      from: fromDate.toISOString(),
      to: toDate.toISOString(),
      granularity: query.granularity,
      currencyNote: "Revenue minor units aggregate captured payments (net of refunds) in UTC.",
      series
    };
  }

  async listUsers(query: AdminUsersQuery): Promise<{
    users: AdminUserListItemDto[];
    total: number;
  }> {
    const filter: Record<string, unknown> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.role) {
      filter.role = query.role;
    }
    if (query.search?.trim()) {
      const rx = new RegExp(escapeRegex(query.search.trim()), "i");
      filter.$or = [{ name: rx }, { emailNormalized: rx }];
    }

    const sortDir = query.sortOrder === "asc" ? 1 : -1;
    const skip = (query.page - 1) * query.limit;

    const [users, total] = await Promise.all([
      UserModel.find(filter)
        .select("-passwordHash -mfa.secretEncrypted -mfa.recoveryCodeHashes")
        .sort({ createdAt: sortDir })
        .skip(skip)
        .limit(query.limit),
      UserModel.countDocuments(filter)
    ]);

    const userIds = users.map((u) => u._id);
    const [wallets, activePlans] = await Promise.all([
      userIds.length > 0 ? CreditWalletModel.find({ userId: { $in: userIds } }) : [],
      userIds.length > 0
        ? UserPlanModel.find({ userId: { $in: userIds }, status: "active" })
        : []
    ]);

    const walletMap = new Map(wallets.map((w) => [w.userId.toString(), w]));
    const planMap = new Map(activePlans.map((up) => [up.userId.toString(), up]));

    const items: AdminUserListItemDto[] = users.map((u) => {
      const id = u._id.toString();
      const wallet = walletMap.get(id);
      const plan = planMap.get(id);
      return {
        id,
        name: u.name,
        email: u.email,
        role: u.role,
        status: u.status,
        emailVerified: u.emailVerifiedAt !== null,
        mfaEnabled: Boolean(u.mfa?.enabled),
        activePlanName: plan?.planName ?? null,
        activePlanSlug: plan?.planSlug ?? null,
        availableCredits: wallet ? wallet.planCredits + wallet.promoCredits : 0,
        lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
        createdAt: u.createdAt.toISOString()
      };
    });

    return { users: items, total };
  }

  async getUserDetail(userId: string): Promise<AdminUserDetailDto> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    }

    const user = await UserModel.findById(userId).select(
      "-passwordHash -mfa.secretEncrypted -mfa.recoveryCodeHashes"
    );
    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    }

    const now = new Date();
    const [wallet, plans, payments, jobs, activeSessionsCount] = await Promise.all([
      CreditWalletModel.findOne({ userId: user._id }),
      UserPlanModel.find({ userId: user._id }).sort({ createdAt: -1 }).limit(10),
      PaymentModel.find({ userId: user._id }).sort({ createdAt: -1 }).limit(10),
      HumanizationJobModel.find({ userId: user._id }).sort({ createdAt: -1 }).limit(10),
      SessionModel.countDocuments({ userId: user._id, revokedAt: null, expiresAt: { $gt: now } })
    ]);

    const mappedPlans = plans.map((up) => toUserPlanDto(up));

    const activePlan = mappedPlans.find((p) => p.status === "active") ?? null;

    return {
      user: {
        ...toAuthUserDto(user),
        lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null
      },
      wallet: wallet ? toCreditWalletDto(wallet) : null,
      activePlan,
      recentPlans: mappedPlans,
      recentPayments: payments.map(toPaymentDto),
      recentJobs: jobs.map(toHumanizationJobDto),
      activeSessionsCount
    };
  }

  async updateUserStatus(
    actorId: Types.ObjectId,
    targetUserId: string,
    input: AdminUpdateUserStatusInput,
    ipAddress: string | null
  ): Promise<AdminUserDetailDto["user"]> {
    if (!Types.ObjectId.isValid(targetUserId)) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    }

    if (actorId.toString() === targetUserId && input.status === "suspended") {
      throw new AppError(400, "CANNOT_SUSPEND_SELF", "Administrators cannot suspend their own account.");
    }

    const updated = await withMongoTransaction(async (session) => {
      const user = await UserModel.findById(targetUserId)
        .select("-passwordHash -mfa.secretEncrypted -mfa.recoveryCodeHashes")
        .session(session);
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }

      if (user.status === "pending_deletion" || user.status === "anonymized") {
        throw new AppError(
          409,
          "INVALID_USER_STATUS",
          `Cannot change status of user in '${user.status}' state.`
        );
      }

      const previousStatus = user.status;
      user.status = input.status;
      await user.save({ session });

      let revokedSessionsCount = 0;
      if (input.status === "suspended") {
        const revokeResult = await SessionModel.updateMany(
          { userId: user._id, revokedAt: null },
          { $set: { revokedAt: new Date() } }
        ).session(session);
        revokedSessionsCount = revokeResult.modifiedCount;
      }

      await AuditLogModel.create(
        [
          {
            actorId,
            actorRole: "admin",
            action: input.status === "suspended" ? "user.suspended" : "user.reactivated",
            targetType: "User",
            targetId: user._id.toString(),
            reason: input.reason,
            metadata: {
              previousStatus,
              newStatus: input.status,
              revokedSessionsCount
            },
            ipAddress
          }
        ],
        { session }
      );

      return user;
    });

    return {
      ...toAuthUserDto(updated),
      lastLoginAt: updated.lastLoginAt ? updated.lastLoginAt.toISOString() : null
    };
  }

  async listJobs(query: AdminJobsQuery): Promise<{
    jobs: AdminJobItemDto[];
    total: number;
  }> {
    const filter: Record<string, unknown> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.provider?.trim()) {
      filter.provider = query.provider.trim();
    }
    if (query.search?.trim()) {
      const rx = new RegExp(escapeRegex(query.search.trim()), "i");
      filter.$or = [{ jobId: rx }, { errorCode: rx }];
    }

    const sortDir = query.sortOrder === "asc" ? 1 : -1;
    const skip = (query.page - 1) * query.limit;

    const [jobs, total] = await Promise.all([
      HumanizationJobModel.find(filter).sort({ createdAt: sortDir }).skip(skip).limit(query.limit),
      HumanizationJobModel.countDocuments(filter)
    ]);

    const userIds = Array.from(new Set(jobs.map((j) => j.userId.toString()))).map(
      (id) => new Types.ObjectId(id)
    );
    const jobIds = jobs.map((j) => j.jobId);

    const [users, results] = await Promise.all([
      userIds.length > 0 ? UserModel.find({ _id: { $in: userIds } }).select("email") : [],
      jobIds.length > 0
        ? HumanizationResultModel.find({ jobId: { $in: jobIds } }).select(
            "jobId inputTokens outputTokens processingDurationMs"
          )
        : []
    ]);

    const emailMap = new Map(users.map((u) => [u._id.toString(), u.email]));
    const resultMap = new Map(results.map((r) => [r.jobId, r]));

    const items: AdminJobItemDto[] = jobs.map((j) => {
      const res = resultMap.get(j.jobId);
      return {
        jobId: j.jobId,
        userId: j.userId.toString(),
        userEmail: emailMap.get(j.userId.toString()) ?? null,
        status: j.status,
        inputWordCount: j.inputWordCount,
        creditsRequired: j.creditsRequired,
        provider: j.provider,
        model: j.model,
        inputTokens: res ? res.inputTokens : null,
        outputTokens: res ? res.outputTokens : null,
        processingDurationMs: res ? res.processingDurationMs : null,
        errorCode: j.errorCode,
        errorMessage: j.errorMessage,
        createdAt: j.createdAt.toISOString(),
        completedAt: j.completedAt ? j.completedAt.toISOString() : null,
        failedAt: j.failedAt ? j.failedAt.toISOString() : null
      };
    });

    return { jobs: items, total };
  }

  async listAuditLogs(query: AdminAuditLogsQuery): Promise<{
    logs: AuditLogDto[];
    total: number;
  }> {
    const filter: Record<string, unknown> = {};
    if (query.action?.trim()) {
      filter.action = new RegExp(escapeRegex(query.action.trim()), "i");
    }
    if (query.targetType?.trim()) {
      filter.targetType = query.targetType.trim();
    }
    if (query.actorId) {
      filter.actorId = new Types.ObjectId(query.actorId);
    }

    const fromDate = parseDateBound(query.from, "start");
    const toDate = parseDateBound(query.to, "end");
    if (fromDate || toDate) {
      const createdAtFilter: Record<string, Date> = {};
      if (fromDate) createdAtFilter.$gte = fromDate;
      if (toDate) createdAtFilter.$lte = toDate;
      filter.createdAt = createdAtFilter;
    }

    const sortDir = query.sortOrder === "asc" ? 1 : -1;
    const skip = (query.page - 1) * query.limit;

    const [logs, total] = await Promise.all([
      AuditLogModel.find(filter).sort({ createdAt: sortDir }).skip(skip).limit(query.limit),
      AuditLogModel.countDocuments(filter)
    ]);

    const actorIds = Array.from(
      new Set(logs.map((l) => l.actorId?.toString()).filter((v): v is string => Boolean(v)))
    ).map((id) => new Types.ObjectId(id));

    const actors =
      actorIds.length > 0 ? await UserModel.find({ _id: { $in: actorIds } }).select("email") : [];
    const actorMap = new Map(actors.map((a) => [a._id.toString(), a.email]));

    const items: AuditLogDto[] = logs.map((l) => ({
      id: l._id.toString(),
      actorId: l.actorId ? l.actorId.toString() : null,
      actorEmail: l.actorId ? (actorMap.get(l.actorId.toString()) ?? null) : null,
      actorRole: l.actorRole,
      action: l.action,
      targetType: l.targetType,
      targetId: l.targetId,
      reason: l.reason,
      metadata: (l.metadata ?? {}) as Record<string, unknown>,
      ipAddress: l.ipAddress,
      createdAt: l.createdAt.toISOString()
    }));

    return { logs: items, total };
  }
}
