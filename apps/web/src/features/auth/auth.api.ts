import { API_ROUTES } from "@xzy/api-contracts";
import type {
  AdminMfaEnrollResult,
  AdminMfaVerifyEnrollmentResult,
  AuthLoginResult,
  AuthMeResult,
  AuthUserDto,
  SessionDto
} from "@xzy/shared-types";
import type {
  ChangePasswordInput,
  ForgotPasswordInput,
  LoginInput,
  MfaCodeInput,
  MfaRecoveryInput,
  RegisterInput,
  ResetPasswordInput,
  VerifyEmailInput
} from "@xzy/validation";
import { apiFetch } from "../../lib/api-client";

export const authApi = {
  me: () => apiFetch<AuthMeResult>(API_ROUTES.auth.me),
  register: (input: RegisterInput) =>
    apiFetch<{ user: AuthUserDto }>(API_ROUTES.auth.register, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  login: (input: LoginInput) =>
    apiFetch<AuthLoginResult>(API_ROUTES.auth.login, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  logout: () =>
    apiFetch<{ loggedOut: boolean }>(API_ROUTES.auth.logout, {
      method: "POST"
    }),
  logoutAll: () =>
    apiFetch<{ loggedOutAll: boolean }>(API_ROUTES.auth.logoutAll, {
      method: "POST"
    }),
  verifyEmail: (input: VerifyEmailInput) =>
    apiFetch<{ user: AuthUserDto }>(API_ROUTES.auth.verifyEmail, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  resendVerification: () =>
    apiFetch<{ sent: boolean }>(API_ROUTES.auth.resendVerification, {
      method: "POST"
    }),
  forgotPassword: (input: ForgotPasswordInput) =>
    apiFetch<{ message: string }>(API_ROUTES.auth.forgotPassword, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  resetPassword: (input: ResetPasswordInput) =>
    apiFetch<{ reset: boolean }>(API_ROUTES.auth.resetPassword, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  changePassword: (input: ChangePasswordInput) =>
    apiFetch<{ changed: boolean }>(API_ROUTES.auth.changePassword, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  listSessions: () => apiFetch<{ sessions: SessionDto[] }>(API_ROUTES.auth.sessions),
  revokeSession: (sessionId: string) =>
    apiFetch<{ revoked: boolean }>(API_ROUTES.auth.sessionById(sessionId), {
      method: "DELETE"
    }),
  enrollMfa: () =>
    apiFetch<AdminMfaEnrollResult>(API_ROUTES.auth.mfaEnroll, {
      method: "POST"
    }),
  verifyMfaEnrollment: (input: MfaCodeInput) =>
    apiFetch<AdminMfaVerifyEnrollmentResult>(API_ROUTES.auth.mfaVerifyEnrollment, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  verifyMfa: (input: MfaCodeInput) =>
    apiFetch<{ user: AuthUserDto }>(API_ROUTES.auth.mfaVerify, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  verifyMfaRecovery: (input: MfaRecoveryInput) =>
    apiFetch<{ user: AuthUserDto }>(API_ROUTES.auth.mfaRecovery, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  adminPing: () => apiFetch<{ ok: boolean; adminMfaVerified: boolean }>(API_ROUTES.admin.ping)
};
