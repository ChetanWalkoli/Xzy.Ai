import { API_ROUTES } from "@xzy/api-contracts";
import type {
  AdminAnalyticsDto,
  AdminJobItemDto,
  AdminOverviewDto,
  AdminUserDetailDto,
  AdminUserListItemDto,
  AuditLogDto,
  CreditWalletDto,
  HumanizationJobStatus,
  PaymentDto,
  PaymentStatus,
  PlanDto,
  UserStatus,
  WebhookEventDto
} from "@xzy/shared-types";
import type {
  AdminCreditAdjustInput,
  AdminUpdateUserStatusInput,
  CreatePlanInput,
  UpdatePlanInput
} from "@xzy/validation";
import { apiFetch, apiFetchEnvelope } from "../../lib/api-client";

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

const DEFAULT_PAGINATION: PaginationMeta = { page: 1, limit: 20, total: 0, totalPages: 1 };

export const adminApi = {
  getOverview: (): Promise<AdminOverviewDto> =>
    apiFetch<AdminOverviewDto>(API_ROUTES.admin.overview),

  getAnalytics: (params: {
    from?: string;
    to?: string;
    granularity?: "day" | "week" | "month";
  }): Promise<AdminAnalyticsDto> => {
    const qs = new URLSearchParams();
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    if (params.granularity) qs.set("granularity", params.granularity);
    const url = `${API_ROUTES.admin.analytics}${qs.toString() ? `?${qs.toString()}` : ""}`;
    return apiFetch<AdminAnalyticsDto>(url);
  },

  listUsers: async (params: {
    page?: number;
    limit?: number;
    search?: string;
    status?: UserStatus;
    role?: "user" | "admin";
  }): Promise<{ users: AdminUserListItemDto[]; pagination: PaginationMeta }> => {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.search?.trim()) qs.set("search", params.search.trim());
    if (params.status) qs.set("status", params.status);
    if (params.role) qs.set("role", params.role);
    const res = await apiFetchEnvelope<{ users: AdminUserListItemDto[] }>(
      `${API_ROUTES.admin.users}${qs.toString() ? `?${qs.toString()}` : ""}`
    );
    return { users: res.data.users, pagination: res.meta.pagination ?? DEFAULT_PAGINATION };
  },

  getUserDetail: (userId: string): Promise<AdminUserDetailDto> =>
    apiFetch<AdminUserDetailDto>(API_ROUTES.admin.userById(userId)),

  updateUserStatus: async (
    userId: string,
    input: AdminUpdateUserStatusInput
  ): Promise<AdminUserDetailDto["user"]> => {
    const data = await apiFetch<{ user: AdminUserDetailDto["user"] }>(
      API_ROUTES.admin.userStatus(userId),
      {
        method: "PATCH",
        body: JSON.stringify(input)
      }
    );
    return data.user;
  },

  adjustCredits: async (input: AdminCreditAdjustInput): Promise<CreditWalletDto> => {
    const data = await apiFetch<{ wallet: CreditWalletDto }>(API_ROUTES.admin.creditsAdjust, {
      method: "POST",
      body: JSON.stringify(input)
    });
    return data.wallet;
  },

  listPlans: async (): Promise<PlanDto[]> => {
    const data = await apiFetch<{ plans: PlanDto[] }>(API_ROUTES.admin.plans);
    return data.plans;
  },

  createPlan: async (input: CreatePlanInput): Promise<PlanDto> => {
    const data = await apiFetch<{ plan: PlanDto }>(API_ROUTES.admin.plans, {
      method: "POST",
      body: JSON.stringify(input)
    });
    return data.plan;
  },

  updatePlan: async (planId: string, input: UpdatePlanInput): Promise<PlanDto> => {
    const data = await apiFetch<{ plan: PlanDto }>(API_ROUTES.admin.planById(planId), {
      method: "PATCH",
      body: JSON.stringify(input)
    });
    return data.plan;
  },

  listPayments: async (params: {
    page?: number;
    limit?: number;
    status?: PaymentStatus;
    search?: string;
  }): Promise<{ payments: PaymentDto[]; pagination: PaginationMeta }> => {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.status) qs.set("status", params.status);
    if (params.search?.trim()) qs.set("search", params.search.trim());
    const res = await apiFetchEnvelope<{ payments: PaymentDto[] }>(
      `${API_ROUTES.admin.payments}${qs.toString() ? `?${qs.toString()}` : ""}`
    );
    return { payments: res.data.payments, pagination: res.meta.pagination ?? DEFAULT_PAGINATION };
  },

  listWebhookEvents: async (params: {
    page?: number;
    limit?: number;
  }): Promise<{ events: WebhookEventDto[]; pagination: PaginationMeta }> => {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    const res = await apiFetchEnvelope<{ events: WebhookEventDto[] }>(
      `${API_ROUTES.admin.webhookEvents}${qs.toString() ? `?${qs.toString()}` : ""}`
    );
    return { events: res.data.events, pagination: res.meta.pagination ?? DEFAULT_PAGINATION };
  },

  listJobs: async (params: {
    page?: number;
    limit?: number;
    status?: HumanizationJobStatus;
    provider?: string;
    search?: string;
  }): Promise<{ jobs: AdminJobItemDto[]; pagination: PaginationMeta }> => {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.status) qs.set("status", params.status);
    if (params.provider?.trim()) qs.set("provider", params.provider.trim());
    if (params.search?.trim()) qs.set("search", params.search.trim());
    const res = await apiFetchEnvelope<{ jobs: AdminJobItemDto[] }>(
      `${API_ROUTES.admin.jobs}${qs.toString() ? `?${qs.toString()}` : ""}`
    );
    return { jobs: res.data.jobs, pagination: res.meta.pagination ?? DEFAULT_PAGINATION };
  },

  listAuditLogs: async (params: {
    page?: number;
    limit?: number;
    action?: string;
    targetType?: string;
    from?: string;
    to?: string;
  }): Promise<{ logs: AuditLogDto[]; pagination: PaginationMeta }> => {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.action?.trim()) qs.set("action", params.action.trim());
    if (params.targetType?.trim()) qs.set("targetType", params.targetType.trim());
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    const res = await apiFetchEnvelope<{ logs: AuditLogDto[] }>(
      `${API_ROUTES.admin.auditLogs}${qs.toString() ? `?${qs.toString()}` : ""}`
    );
    return { logs: res.data.logs, pagination: res.meta.pagination ?? DEFAULT_PAGINATION };
  }
};
