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

export type PlanBillingInterval = "none" | "one_time_30d" | "monthly";
export type UserPlanStatus = "active" | "expired" | "superseded" | "cancelled";
export type UserPlanSource = "registration" | "free_activation" | "payment" | "admin";

export type CreditTransactionType =
  | "PLAN_GRANT"
  | "PROMOTIONAL_GRANT"
  | "RESERVATION"
  | "CONSUMPTION"
  | "REFUND"
  | "EXPIRATION"
  | "ADMIN_ADJUSTMENT";

export type CreditBucket = "plan" | "promo" | "mixed";

export type CreditReservationStatus = "RESERVED" | "FINALIZED" | "REFUNDED" | "EXPIRED";

export interface PlanDto {
  id: string;
  name: string;
  slug: string;
  description: string;
  priceInPaise: number;
  currency: string;
  billingInterval: PlanBillingInterval;
  durationDays: number;
  credits: number;
  wordLimit: number;
  maxCustomInstructionChars: number;
  maxDocumentVersions: number;
  features: string[];
  isActive: boolean;
  isPublic: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserPlanDto {
  id: string;
  userId: string;
  planId: string;
  planSlug: string;
  planName: string;
  status: UserPlanStatus;
  startsAt: string;
  expiresAt: string | null;
  activatedAt: string;
  source: UserPlanSource;
}

export interface CreditWalletDto {
  id: string;
  userId: string;
  availableCredits: number;
  reservedCredits: number;
  planCredits: number;
  planCreditsExpiresAt: string | null;
  promoCredits: number;
  lifetimeEarned: number;
  lifetimeConsumed: number;
  updatedAt: string;
}

export interface CreditLedgerEntryDto {
  id: string;
  type: CreditTransactionType;
  bucket: CreditBucket;
  amount: number;
  balanceAfter: number;
  referenceType: string;
  referenceId: string;
  description: string;
  createdAt: string;
}

export interface CreditReservationDto {
  id: string;
  userId: string;
  amount: number;
  status: CreditReservationStatus;
  referenceType: string;
  referenceId: string;
  reservedAt: string;
  finalizedAt: string | null;
  expiresAt: string;
}

export interface CreditSummaryDto {
  wallet: CreditWalletDto;
  activePlan: UserPlanDto | null;
  activeReservationsCount: number;
}

export type HumanizationTone = "natural" | "professional" | "casual" | "academic";
export type HumanizationStyle = "balanced" | "conversational" | "concise";
export type HumanizationStrength = "light" | "medium" | "strong";

export interface HumanizationSettings {
  tone: HumanizationTone;
  style: HumanizationStyle;
  strength: HumanizationStrength;
}

export type HumanizationJobStatus =
  | "PENDING"
  | "QUEUED"
  | "PROCESSING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export interface HumanizationJobDto {
  jobId: string;
  status: HumanizationJobStatus;
  progress: number;
  inputWordCount: number;
  creditsRequired: number;
  settings: HumanizationSettings;
  provider: string | null;
  model: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
  cancelledAt: string | null;
}

export interface HumanizationResultDto {
  jobId: string;
  originalText: string;
  humanizedText: string;
  inputWordCount: number;
  outputWordCount: number;
  provider: string;
  model: string;
  processingDurationMs: number;
  createdAt: string;
}

export interface HumanizationHistoryItemDto {
  jobId: string;
  status: HumanizationJobStatus;
  inputWordCount: number;
  creditsRequired: number;
  settings: HumanizationSettings;
  originalPreview: string;
  outputPreview: string | null;
  processingDurationMs: number | null;
  createdAt: string;
  completedAt: string | null;
}

export type PaymentStatus =
  | "CREATED"
  | "ORDER_CREATED"
  | "PENDING"
  | "AUTHORIZED"
  | "CAPTURED"
  | "FAILED"
  | "EXPIRED"
  | "CANCELLED"
  | "REFUNDED"
  | "PARTIALLY_REFUNDED";

export type PaymentFulfillmentStatus = "NOT_STARTED" | "PROCESSING" | "FULFILLED" | "FAILED";

export type WebhookProcessingStatus = "RECEIVED" | "PROCESSED" | "IGNORED" | "FAILED";

export interface PaymentPlanSnapshot {
  slug: string;
  name: string;
  priceInPaise: number;
  currency: string;
  credits: number;
  durationDays: number;
}

export interface PaymentDto {
  id: string;
  internalOrderId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  amountInPaise: number;
  currency: string;
  status: PaymentStatus;
  fulfillmentStatus: PaymentFulfillmentStatus;
  checkoutSignatureVerified: boolean;
  refundedAmountInPaise: number;
  planSnapshot: PaymentPlanSnapshot;
  paymentCapturedAt: string | null;
  planActivatedAt: string | null;
  failureCode: string | null;
  failureDescription: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePaymentOrderResult {
  payment: PaymentDto;
  razorpayKeyId: string;
  razorpayOrderId: string;
  amountInPaise: number;
  currency: string;
}

export interface VerifyPaymentResult {
  payment: PaymentDto;
  fulfilled: boolean;
}

export interface WebhookEventDto {
  id: string;
  razorpayEventId: string;
  eventType: string;
  relatedOrderId: string | null;
  relatedPaymentId: string | null;
  processingStatus: WebhookProcessingStatus;
  failureReason: string | null;
  receivedAt: string;
  processedAt: string | null;
}

export interface SavedDocumentDto {
  id: string;
  title: string;
  originalText: string;
  humanizedText: string;
  wordCount: number;
  tone: HumanizationTone;
  style: HumanizationStyle;
  strength: HumanizationStrength;
  sourceJobId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardOverviewDto {
  wallet: CreditWalletDto;
  activePlan: UserPlanDto | null;
  stats: {
    totalJobs: number;
    completedJobs: number;
    totalDocuments: number;
    totalWordsHumanized: number;
  };
  recentJobs: HumanizationJobDto[];
  recentPayments: PaymentDto[];
}

export interface AdminRevenueByCurrencyDto {
  currency: string;
  grossCapturedInMinorUnits: number;
  fulfilledInMinorUnits: number;
  refundedInMinorUnits: number;
  netInMinorUnits: number;
  capturedCount: number;
  fulfilledCount: number;
  refundCount: number;
}

export interface AdminOverviewDto {
  users: {
    total: number;
    active: number;
    suspended: number;
    verified: number;
    admins: number;
  };
  plans: {
    activeUserPlans: number;
    activePaidPlans: number;
    activeFreePlans: number;
  };
  payments: {
    byCurrency: AdminRevenueByCurrencyDto[];
    pendingOrAuthorizedCount: number;
    failedCount: number;
  };
  credits: {
    availablePlanCredits: number;
    availablePromoCredits: number;
    reservedCredits: number;
    lifetimeConsumed: number;
    expiredCredits: number;
  };
  jobs: {
    total: number;
    completed: number;
    failed: number;
    queuedOrProcessing: number;
    failureRatePercent: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    avgProcessingDurationMs: number | null;
  };
  aiCost: {
    available: boolean;
    note: string;
  };
  operational: {
    failedWebhooksCount: number;
    staleActiveReservationsCount: number;
  };
}

export interface AdminAnalyticsPointDto {
  period: string;
  newUsers: number;
  capturedPaymentsCount: number;
  fulfilledPaymentsCount: number;
  grossCapturedInMinorUnits: number;
  refundedInMinorUnits: number;
  netRevenueInMinorUnits: number;
  jobsTotal: number;
  jobsCompleted: number;
  jobsFailed: number;
  creditsConsumed: number;
  creditsExpired: number;
}

export interface AdminAnalyticsDto {
  from: string;
  to: string;
  granularity: "day" | "week" | "month";
  currencyNote: string;
  series: AdminAnalyticsPointDto[];
}

export interface AdminUserListItemDto {
  id: string;
  name: string;
  email: string | null;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  mfaEnabled: boolean;
  activePlanName: string | null;
  activePlanSlug: string | null;
  availableCredits: number;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AdminUserDetailDto {
  user: AuthUserDto & { lastLoginAt: string | null };
  wallet: CreditWalletDto | null;
  activePlan: UserPlanDto | null;
  recentPlans: UserPlanDto[];
  recentPayments: PaymentDto[];
  recentJobs: HumanizationJobDto[];
  activeSessionsCount: number;
}

export interface AdminJobItemDto {
  jobId: string;
  userId: string;
  userEmail: string | null;
  status: HumanizationJobStatus;
  inputWordCount: number;
  creditsRequired: number;
  provider: string | null;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  processingDurationMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  failedAt: string | null;
}

export interface AuditLogDto {
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  actorRole: "user" | "admin" | "system";
  action: string;
  targetType: string;
  targetId: string;
  reason: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface NotificationPreferencesDto {
  emailProduct: boolean;
  emailBilling: boolean;
  inAppAll: boolean;
}

export type NotificationType =
  | "welcome"
  | "payment_success"
  | "payment_failed"
  | "low_credits"
  | "plan_expiring"
  | "job_failed"
  | "support_reply"
  | "deletion_update";

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  actionUrl: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export type SupportTicketCategory =
  | "account"
  | "payment"
  | "subscription"
  | "credits"
  | "humanizer"
  | "technical"
  | "other";

export type SupportTicketStatus =
  | "open"
  | "in_progress"
  | "waiting_for_user"
  | "resolved"
  | "closed";

export type SupportTicketPriority = "low" | "normal" | "high";

export interface SupportTicketDto {
  id: string;
  userId: string;
  userEmail?: string | null;
  ticketNumber: string;
  category: SupportTicketCategory;
  subject: string;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  assignedAdminId: string | null;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupportMessageDto {
  id: string;
  ticketId: string;
  senderId: string;
  senderRole: "user" | "admin";
  body: string;
  isInternalNote: boolean;
  createdAt: string;
}

export type DeletionRequestStatus = "requested" | "processing" | "completed" | "cancelled";

export interface DeletionRequestSummaryDto {
  documentsDeleted: number;
  sessionsRevoked: number;
  jobsScrubbed: number;
  resultsDeleted: number;
  notificationsDeleted: number;
  supportMessagesRedacted: number;
  reservationsRefunded: number;
}

export interface DeletionRequestDto {
  id: string;
  userId: string;
  status: DeletionRequestStatus;
  reason: string | null;
  scheduledFor: string;
  completedAt: string | null;
  summary: DeletionRequestSummaryDto | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreditGrantExportDto {
  id: string;
  bucket: "plan" | "promo";
  sourceType: "PLAN_GRANT" | "PROMOTIONAL_GRANT" | "ADMIN_ADJUSTMENT";
  referenceType: string;
  referenceId: string;
  initialAmount: number;
  remainingAmount: number;
  reservedAmount: number;
  consumedAmount: number;
  expiredAmount: number;
  status: "ACTIVE" | "DEPLETED" | "EXPIRED";
  expiresAt: string | null;
  createdAt: string;
}

export interface PrivacyExportDto {
  exportedAt: string;
  retentionNotice: string;
  exportMetadata: {
    complete: boolean;
    batchSize: number;
    truncatedCategories: string[];
    counts: {
      sessions: number;
      plans: number;
      creditGrants: number;
      creditLedger: number;
      payments: number;
      documents: number;
      humanizationJobs: number;
      notifications: number;
      supportTickets: number;
    };
  };
  profile: AuthUserDto & {
    acceptedTermsAt: string;
    lastLoginAt: string | null;
    notificationPreferences: NotificationPreferencesDto;
  };
  sessions: SessionDto[];
  plans: UserPlanDto[];
  creditWallet: CreditWalletDto | null;
  creditGrants: CreditGrantExportDto[];
  creditLedger: CreditLedgerEntryDto[];
  payments: PaymentDto[];
  documents: SavedDocumentDto[];
  humanizationJobs: Array<
    HumanizationJobDto & { inputText: string | null; humanizedText: string | null }
  >;
  notifications: NotificationDto[];
  supportTickets: Array<{
    ticket: SupportTicketDto;
    messages: SupportMessageDto[];
  }>;
  deletionRequest: DeletionRequestDto | null;
}
