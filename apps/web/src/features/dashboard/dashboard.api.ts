import { API_ROUTES } from "@xzy/api-contracts";
import type {
  AuthUserDto,
  DashboardOverviewDto,
  SavedDocumentDto
} from "@xzy/shared-types";
import type { CreateDocumentInput, UpdateDocumentInput } from "@xzy/validation";
import { apiFetch, apiFetchEnvelope } from "../../lib/api-client";

export const dashboardApi = {
  getOverview: (): Promise<DashboardOverviewDto> =>
    apiFetch<DashboardOverviewDto>(API_ROUTES.dashboard.overview),

  listDocuments: async (params: {
    page?: number;
    limit?: number;
    search?: string;
  }): Promise<{
    documents: SavedDocumentDto[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }> => {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.search?.trim()) qs.set("search", params.search.trim());
    const url = `${API_ROUTES.documents.list}${qs.toString() ? `?${qs.toString()}` : ""}`;
    const res = await apiFetchEnvelope<{ documents: SavedDocumentDto[] }>(url);
    return {
      documents: res.data.documents,
      pagination: res.meta.pagination ?? { page: 1, limit: 20, total: 0, totalPages: 1 }
    };
  },

  createDocument: async (input: CreateDocumentInput): Promise<SavedDocumentDto> => {
    const data = await apiFetch<{ document: SavedDocumentDto }>(API_ROUTES.documents.create, {
      method: "POST",
      body: JSON.stringify(input)
    });
    return data.document;
  },

  updateDocument: async (
    documentId: string,
    input: UpdateDocumentInput
  ): Promise<SavedDocumentDto> => {
    const data = await apiFetch<{ document: SavedDocumentDto }>(
      API_ROUTES.documents.byId(documentId),
      {
        method: "PATCH",
        body: JSON.stringify(input)
      }
    );
    return data.document;
  },

  deleteDocument: async (documentId: string): Promise<void> => {
    await apiFetch<{ deleted: boolean }>(API_ROUTES.documents.byId(documentId), {
      method: "DELETE"
    });
  },

  updateProfile: async (name: string): Promise<AuthUserDto> => {
    const data = await apiFetch<{ user: AuthUserDto }>(API_ROUTES.users.me, {
      method: "PATCH",
      body: JSON.stringify({ name })
    });
    return data.user;
  }
};
