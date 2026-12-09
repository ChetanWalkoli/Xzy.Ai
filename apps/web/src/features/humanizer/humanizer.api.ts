import { API_ROUTES } from "@xzy/api-contracts";
import type {
  HumanizationHistoryItemDto,
  HumanizationJobDto,
  HumanizationJobStatus,
  HumanizationResultDto
} from "@xzy/shared-types";
import type { SubmitHumanizationInput } from "@xzy/validation";
import { apiFetch } from "../../lib/api-client";

export const humanizerApi = {
  submit: (input: SubmitHumanizationInput, idempotencyKey: string) =>
    apiFetch<{ job: HumanizationJobDto }>(API_ROUTES.humanizations.create, {
      method: "POST",
      headers: {
        "Idempotency-Key": idempotencyKey
      },
      body: JSON.stringify(input)
    }),
  getStatus: (jobId: string) =>
    apiFetch<{ job: HumanizationJobDto }>(API_ROUTES.humanizations.byId(jobId)),
  getResult: (jobId: string) =>
    apiFetch<{ result: HumanizationResultDto }>(API_ROUTES.humanizations.result(jobId)),
  cancel: (jobId: string) =>
    apiFetch<{ job: HumanizationJobDto }>(API_ROUTES.humanizations.cancel(jobId), {
      method: "POST"
    }),
  listHistory: (params: { page: number; limit: number; status?: HumanizationJobStatus }) => {
    const search = new URLSearchParams({
      page: String(params.page),
      limit: String(params.limit)
    });
    if (params.status) {
      search.set("status", params.status);
    }
    return apiFetch<{ items: HumanizationHistoryItemDto[] }>(
      `${API_ROUTES.humanizations.list}?${search.toString()}`
    );
  }
};
