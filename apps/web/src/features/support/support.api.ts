import { API_ROUTES } from "@xzy/api-contracts";
import type {
  SupportMessageDto,
  SupportTicketDto,
  SupportTicketStatus
} from "@xzy/shared-types";
import type {
  AdminCreateSupportMessageInput,
  AdminSupportTicketsQuery,
  AdminUpdateSupportTicketInput,
  CreateSupportMessageInput,
  CreateSupportTicketInput
} from "@xzy/validation";
import { apiFetch, apiFetchEnvelope } from "../../lib/api-client";
import type { PaginationMeta } from "../admin/admin.api";

const DEFAULT_PAGINATION: PaginationMeta = { page: 1, limit: 20, total: 0, totalPages: 1 };

export const supportApi = {
  createTicket: (
    input: CreateSupportTicketInput
  ): Promise<{ ticket: SupportTicketDto; message: SupportMessageDto }> =>
    apiFetch<{ ticket: SupportTicketDto; message: SupportMessageDto }>(
      API_ROUTES.support.tickets,
      {
        method: "POST",
        body: JSON.stringify(input)
      }
    ),

  listTickets: async (params: {
    page?: number;
    limit?: number;
    status?: SupportTicketStatus;
  }): Promise<{ tickets: SupportTicketDto[]; pagination: PaginationMeta }> => {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.status) qs.set("status", params.status);
    const res = await apiFetchEnvelope<{ tickets: SupportTicketDto[] }>(
      `${API_ROUTES.support.tickets}${qs.toString() ? `?${qs.toString()}` : ""}`
    );
    return { tickets: res.data.tickets, pagination: res.meta.pagination ?? DEFAULT_PAGINATION };
  },

  getTicketDetail: (
    ticketId: string
  ): Promise<{ ticket: SupportTicketDto; messages: SupportMessageDto[] }> =>
    apiFetch<{ ticket: SupportTicketDto; messages: SupportMessageDto[] }>(
      API_ROUTES.support.ticketById(ticketId)
    ),

  addUserMessage: (
    ticketId: string,
    input: CreateSupportMessageInput
  ): Promise<{ ticket: SupportTicketDto; message: SupportMessageDto }> =>
    apiFetch<{ ticket: SupportTicketDto; message: SupportMessageDto }>(
      API_ROUTES.support.ticketMessages(ticketId),
      {
        method: "POST",
        body: JSON.stringify(input)
      }
    ),

  listAdminTickets: async (
    params: Partial<AdminSupportTicketsQuery>
  ): Promise<{ tickets: SupportTicketDto[]; pagination: PaginationMeta }> => {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.status) qs.set("status", params.status);
    if (params.category) qs.set("category", params.category);
    if (params.search?.trim()) qs.set("search", params.search.trim());
    const res = await apiFetchEnvelope<{ tickets: SupportTicketDto[] }>(
      `${API_ROUTES.admin.supportTickets}${qs.toString() ? `?${qs.toString()}` : ""}`
    );
    return { tickets: res.data.tickets, pagination: res.meta.pagination ?? DEFAULT_PAGINATION };
  },

  getAdminTicketDetail: (
    ticketId: string
  ): Promise<{ ticket: SupportTicketDto; messages: SupportMessageDto[] }> =>
    apiFetch<{ ticket: SupportTicketDto; messages: SupportMessageDto[] }>(
      API_ROUTES.admin.supportTicketById(ticketId)
    ),

  updateAdminTicket: async (
    ticketId: string,
    input: AdminUpdateSupportTicketInput
  ): Promise<SupportTicketDto> => {
    const data = await apiFetch<{ ticket: SupportTicketDto }>(
      API_ROUTES.admin.supportTicketById(ticketId),
      {
        method: "PATCH",
        body: JSON.stringify(input)
      }
    );
    return data.ticket;
  },

  addAdminMessage: (
    ticketId: string,
    input: AdminCreateSupportMessageInput
  ): Promise<{ ticket: SupportTicketDto; message: SupportMessageDto }> =>
    apiFetch<{ ticket: SupportTicketDto; message: SupportMessageDto }>(
      API_ROUTES.admin.supportTicketMessages(ticketId),
      {
        method: "POST",
        body: JSON.stringify(input)
      }
    )
};
