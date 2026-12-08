import type { ApiSuccessResponse, HealthStatusData } from "@xzy/shared-types";

export const API_V1_PREFIX = "/api/v1";

export const API_ROUTES = {
  health: `${API_V1_PREFIX}/health`
} as const;

export type HealthCheckResponse = ApiSuccessResponse<HealthStatusData>;
