export type UserRole = "user" | "admin";

export interface ApiMeta {
  requestId: string;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta: ApiMeta;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
  };
  meta: ApiMeta;
}

export type ServiceDependencyState = "up" | "down";

export interface HealthStatusData {
  status: "ok" | "degraded";
  service: string;
  environment: string;
  timestamp: string;
  dependencies: {
    db: ServiceDependencyState;
    redis: ServiceDependencyState;
  };
}
