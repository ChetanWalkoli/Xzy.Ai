import { API_ROUTES } from "@xzy/api-contracts";
import type {
  CreditLedgerEntryDto,
  CreditSummaryDto,
  CreditTransactionType,
  CreditWalletDto,
  PlanDto,
  UserPlanDto
} from "@xzy/shared-types";
import { apiFetch } from "../../lib/api-client";

export const billingApi = {
  listPlans: () => apiFetch<{ plans: PlanDto[] }>(API_ROUTES.plans.list),
  getPlanBySlug: (slug: string) => apiFetch<{ plan: PlanDto }>(API_ROUTES.plans.bySlug(slug)),
  getCurrentPlan: () =>
    apiFetch<{ activePlan: UserPlanDto | null; plan: PlanDto | null }>(API_ROUTES.billing.plan),
  activateFreePlan: () =>
    apiFetch<{ activePlan: UserPlanDto }>(API_ROUTES.billing.activateFreePlan, {
      method: "POST"
    }),
  getWallet: () => apiFetch<{ wallet: CreditWalletDto }>(API_ROUTES.credits.wallet),
  getSummary: () => apiFetch<CreditSummaryDto>(API_ROUTES.credits.summary),
  getHistory: (params: { page: number; limit: number; type?: CreditTransactionType }) => {
    const search = new URLSearchParams({
      page: String(params.page),
      limit: String(params.limit)
    });
    if (params.type) {
      search.set("type", params.type);
    }
    return apiFetch<{ entries: CreditLedgerEntryDto[] }>(
      `${API_ROUTES.credits.history}?${search.toString()}`
    );
  }
};
