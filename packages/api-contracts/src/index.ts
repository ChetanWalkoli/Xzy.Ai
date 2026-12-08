import type {
  AdminMfaEnrollResult,
  AdminMfaVerifyEnrollmentResult,
  ApiSuccessResponse,
  AuthLoginResult,
  AuthMeResult,
  AuthUserDto,
  HealthStatusData,
  SessionDto
} from "@xzy/shared-types";

export const API_V1_PREFIX = "/api/v1";

export const API_ROUTES = {
  health: `${API_V1_PREFIX}/health`,
  auth: {
    register: `${API_V1_PREFIX}/auth/register`,
    verifyEmail: `${API_V1_PREFIX}/auth/verify-email`,
    resendVerification: `${API_V1_PREFIX}/auth/resend-verification`,
    login: `${API_V1_PREFIX}/auth/login`,
    logout: `${API_V1_PREFIX}/auth/logout`,
    logoutAll: `${API_V1_PREFIX}/auth/logout-all`,
    me: `${API_V1_PREFIX}/auth/me`,
    sessions: `${API_V1_PREFIX}/auth/sessions`,
    sessionById: (sessionId: string) => `${API_V1_PREFIX}/auth/sessions/${sessionId}`,
    forgotPassword: `${API_V1_PREFIX}/auth/forgot-password`,
    resetPassword: `${API_V1_PREFIX}/auth/reset-password`,
    changePassword: `${API_V1_PREFIX}/auth/change-password`,
    mfaEnroll: `${API_V1_PREFIX}/auth/mfa/enroll`,
    mfaVerifyEnrollment: `${API_V1_PREFIX}/auth/mfa/verify-enrollment`,
    mfaVerify: `${API_V1_PREFIX}/auth/mfa/verify`,
    mfaRecovery: `${API_V1_PREFIX}/auth/mfa/recovery`
  },
  users: {
    me: `${API_V1_PREFIX}/users/me`
  },
  admin: {
    ping: `${API_V1_PREFIX}/admin/ping`
  }
} as const;

export type HealthCheckResponse = ApiSuccessResponse<HealthStatusData>;
export type RegisterResponse = ApiSuccessResponse<{ user: AuthUserDto }>;
export type LoginResponse = ApiSuccessResponse<AuthLoginResult>;
export type AuthMeResponse = ApiSuccessResponse<AuthMeResult>;
export type SessionsListResponse = ApiSuccessResponse<{ sessions: SessionDto[] }>;
export type MfaEnrollResponse = ApiSuccessResponse<AdminMfaEnrollResult>;
export type MfaVerifyEnrollmentResponse = ApiSuccessResponse<AdminMfaVerifyEnrollmentResult>;
export type MfaVerifyResponse = ApiSuccessResponse<{ user: AuthUserDto }>;
