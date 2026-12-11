import { API_ROUTES } from "@xzy/api-contracts";
import type {
  NotificationDto,
  NotificationPreferencesDto
} from "@xzy/shared-types";
import type { UpdateNotificationPreferencesInput } from "@xzy/validation";
import { apiFetch, apiFetchEnvelope } from "../../lib/api-client";
import type { PaginationMeta } from "../admin/admin.api";

const DEFAULT_PAGINATION: PaginationMeta = { page: 1, limit: 20, total: 0, totalPages: 1 };

export const notificationsApi = {
  list: async (params: {
    page?: number;
    limit?: number;
    unreadOnly?: boolean;
  }): Promise<{
    notifications: NotificationDto[];
    unreadCount: number;
    pagination: PaginationMeta;
  }> => {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.unreadOnly) qs.set("unreadOnly", "true");
    const res = await apiFetchEnvelope<{
      notifications: NotificationDto[];
      unreadCount: number;
    }>(`${API_ROUTES.notifications.list}${qs.toString() ? `?${qs.toString()}` : ""}`);
    return {
      notifications: res.data.notifications,
      unreadCount: res.data.unreadCount,
      pagination: res.meta.pagination ?? DEFAULT_PAGINATION
    };
  },

  markRead: async (notificationId: string): Promise<NotificationDto> => {
    const data = await apiFetch<{ notification: NotificationDto }>(
      API_ROUTES.notifications.readById(notificationId),
      { method: "PATCH" }
    );
    return data.notification;
  },

  markAllRead: (): Promise<{ updatedCount: number }> =>
    apiFetch<{ updatedCount: number }>(API_ROUTES.notifications.readAll, {
      method: "POST"
    }),

  getPreferences: async (): Promise<NotificationPreferencesDto> => {
    const data = await apiFetch<{ preferences: NotificationPreferencesDto }>(
      API_ROUTES.notifications.preferences
    );
    return data.preferences;
  },

  updatePreferences: async (
    input: UpdateNotificationPreferencesInput
  ): Promise<NotificationPreferencesDto> => {
    const data = await apiFetch<{ preferences: NotificationPreferencesDto }>(
      API_ROUTES.notifications.preferences,
      {
        method: "PATCH",
        body: JSON.stringify(input)
      }
    );
    return data.preferences;
  }
};
