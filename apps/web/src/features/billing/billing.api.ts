import { API_ROUTES } from "@xzy/api-contracts";
import type {
  CreatePaymentOrderResult,
  CreditLedgerEntryDto,
  CreditSummaryDto,
  CreditTransactionType,
  CreditWalletDto,
  PaymentDto,
  PaymentStatus,
  PlanDto,
  UserPlanDto,
  VerifyPaymentResult
} from "@xzy/shared-types";
import type { VerifyPaymentInput } from "@xzy/validation";
import { apiFetch } from "../../lib/api-client";

export const billingApi = {
  listPlans: () =>
    apiFetch<{ plans: PlanDto[]; paymentsConfigured?: boolean }>(API_ROUTES.plans.list),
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
  },
  createPaymentOrder: (planId: string, idempotencyKey: string) =>
    apiFetch<CreatePaymentOrderResult>(API_ROUTES.payments.orders, {
      method: "POST",
      headers: {
        "Idempotency-Key": idempotencyKey
      },
      body: JSON.stringify({ planId })
    }),
  verifyPayment: (input: VerifyPaymentInput) =>
    apiFetch<VerifyPaymentResult>(API_ROUTES.payments.verify, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  getPaymentById: (paymentId: string) =>
    apiFetch<{ payment: PaymentDto }>(API_ROUTES.payments.byId(paymentId)),
  listPaymentHistory: (params: { page: number; limit: number; status?: PaymentStatus }) => {
    const search = new URLSearchParams({
      page: String(params.page),
      limit: String(params.limit)
    });
    if (params.status) {
      search.set("status", params.status);
    }
    return apiFetch<{ payments: PaymentDto[] }>(
      `${API_ROUTES.payments.history}?${search.toString()}`
    );
  }
};
