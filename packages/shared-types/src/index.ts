export type UserRole = "user" | "admin";

export type UserStatus = "active" | "suspended" | "pending_deletion" | "anonymized";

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

export interface AuthUserDto {
  id: string;
  name: string;
  email: string | null;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  mfaEnabled: boolean;
  createdAt: string;
}

export interface SessionDto {
  id: string;
  userAgent: string;
  ipAddress: string;
  deviceLabel: string | null;
  lastActiveAt: string;
  expiresAt: string;
  createdAt: string;
  isCurrent: boolean;
}

export interface AuthLoginResult {
  user: AuthUserDto;
  mfaRequired: boolean;
  mfaEnrollmentRequired: boolean;
}

export interface AuthMeResult {
  user: AuthUserDto;
  mfaPending: boolean;
}

export interface AdminMfaEnrollResult {
  otpauthUri: string;
  secretMasked: string;
}

export interface AdminMfaVerifyEnrollmentResult {
  recoveryCodes: string[];
}
