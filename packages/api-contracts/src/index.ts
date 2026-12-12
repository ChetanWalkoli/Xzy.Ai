import type {
  AdminMfaEnrollResult,
  AdminMfaVerifyEnrollmentResult,
  ApiSuccessResponse,
  AuthLoginResult,
  AuthMeResult,
  AuthUserDto,
  CreatePaymentOrderResult,
  CreditLedgerEntryDto,
  CreditSummaryDto,
  CreditWalletDto,
  HealthStatusData,
  HumanizationHistoryItemDto,
  HumanizationJobDto,
  HumanizationResultDto,
  PaymentDto,
  PlanDto,
  SessionDto,
  UserPlanDto,
  VerifyPaymentResult,
  WebhookEventDto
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
  plans: {
    list: `${API_V1_PREFIX}/plans`,
    bySlug: (slug: string) => `${API_V1_PREFIX}/plans/${slug}`
  },
  billing: {
    plan: `${API_V1_PREFIX}/billing/plan`,
    activateFreePlan: `${API_V1_PREFIX}/billing/activate-free-plan`
  },
  credits: {
    wallet: `${API_V1_PREFIX}/credits/wallet`,
    history: `${API_V1_PREFIX}/credits/history`,
    summary: `${API_V1_PREFIX}/credits/summary`
  },
  humanizations: {
    list: `${API_V1_PREFIX}/humanizations`,
    create: `${API_V1_PREFIX}/humanizations`,
    byId: (jobId: string) => `${API_V1_PREFIX}/humanizations/${jobId}`,
    result: (jobId: string) => `${API_V1_PREFIX}/humanizations/${jobId}/result`,
    cancel: (jobId: string) => `${API_V1_PREFIX}/humanizations/${jobId}/cancel`
  },
  payments: {
    orders: `${API_V1_PREFIX}/payments/orders`,
    verify: `${API_V1_PREFIX}/payments/verify`,
    webhook: `${API_V1_PREFIX}/payments/webhook`,
    list: `${API_V1_PREFIX}/payments`,
    history: `${API_V1_PREFIX}/payments/history`,
    byId: (paymentId: string) => `${API_V1_PREFIX}/payments/${paymentId}`,
    statusById: (paymentId: string) => `${API_V1_PREFIX}/payments/${paymentId}/status`
  },
  webhooks: {
    razorpay: `${API_V1_PREFIX}/webhooks/razorpay`
  },
  dashboard: {
    overview: `${API_V1_PREFIX}/dashboard/overview`
  },
  documents: {
    list: `${API_V1_PREFIX}/documents`,
    create: `${API_V1_PREFIX}/documents`,
    byId: (documentId: string) => `${API_V1_PREFIX}/documents/${documentId}`
  },
  notifications: {
    list: `${API_V1_PREFIX}/notifications`,
    readById: (notificationId: string) => `${API_V1_PREFIX}/notifications/${notificationId}/read`,
    readAll: `${API_V1_PREFIX}/notifications/read-all`,
    preferences: `${API_V1_PREFIX}/notifications/preferences`
  },
  support: {
    tickets: `${API_V1_PREFIX}/support/tickets`,
    ticketById: (ticketId: string) => `${API_V1_PREFIX}/support/tickets/${ticketId}`,
    ticketMessages: (ticketId: string) => `${API_V1_PREFIX}/support/tickets/${ticketId}/messages`
  },
  privacy: {
    exportData: `${API_V1_PREFIX}/privacy/export`,
    deletionRequest: `${API_V1_PREFIX}/privacy/deletion-request`
  },
  admin: {
    ping: `${API_V1_PREFIX}/admin/ping`,
    overview: `${API_V1_PREFIX}/admin/overview`,
    analytics: `${API_V1_PREFIX}/admin/analytics`,
    users: `${API_V1_PREFIX}/admin/users`,
    userById: (userId: string) => `${API_V1_PREFIX}/admin/users/${userId}`,
    userStatus: (userId: string) => `${API_V1_PREFIX}/admin/users/${userId}/status`,
    plans: `${API_V1_PREFIX}/admin/plans`,
    planById: (planId: string) => `${API_V1_PREFIX}/admin/plans/${planId}`,
    creditsAdjust: `${API_V1_PREFIX}/admin/credits/adjust`,
    payments: `${API_V1_PREFIX}/admin/payments`,
    paymentById: (paymentId: string) => `${API_V1_PREFIX}/admin/payments/${paymentId}`,
    webhookEvents: `${API_V1_PREFIX}/admin/webhook-events`,
    jobs: `${API_V1_PREFIX}/admin/jobs`,
    auditLogs: `${API_V1_PREFIX}/admin/audit-logs`,
    supportTickets: `${API_V1_PREFIX}/admin/support/tickets`,
    supportTicketById: (ticketId: string) => `${API_V1_PREFIX}/admin/support/tickets/${ticketId}`,
    supportTicketMessages: (ticketId: string) =>
      `${API_V1_PREFIX}/admin/support/tickets/${ticketId}/messages`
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

export type PlansListResponse = ApiSuccessResponse<{ plans: PlanDto[] }>;
export type PlanDetailResponse = ApiSuccessResponse<{ plan: PlanDto }>;
export type BillingPlanResponse = ApiSuccessResponse<{ activePlan: UserPlanDto | null; plan: PlanDto | null }>;
export type CreditWalletResponse = ApiSuccessResponse<{ wallet: CreditWalletDto }>;
export type CreditHistoryResponse = ApiSuccessResponse<{ entries: CreditLedgerEntryDto[] }>;
export type CreditSummaryResponse = ApiSuccessResponse<CreditSummaryDto>;
export type SubmitHumanizationResponse = ApiSuccessResponse<{ job: HumanizationJobDto }>;
export type HumanizationStatusResponse = ApiSuccessResponse<{ job: HumanizationJobDto }>;
export type HumanizationResultResponse = ApiSuccessResponse<{ result: HumanizationResultDto }>;
export type HumanizationHistoryResponse = ApiSuccessResponse<{ items: HumanizationHistoryItemDto[] }>;
export type CreatePaymentOrderResponse = ApiSuccessResponse<CreatePaymentOrderResult>;
export type VerifyPaymentResponse = ApiSuccessResponse<VerifyPaymentResult>;
export type PaymentDetailResponse = ApiSuccessResponse<{ payment: PaymentDto }>;
export type PaymentHistoryResponse = ApiSuccessResponse<{ payments: PaymentDto[] }>;
export type AdminWebhookEventsResponse = ApiSuccessResponse<{ events: WebhookEventDto[] }>;
