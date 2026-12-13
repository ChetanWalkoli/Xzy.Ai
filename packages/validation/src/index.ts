import { z } from "zod";

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sortOrder: z.enum(["asc", "desc"]).default("desc")
});

export const idempotencyKeySchema = z.string().uuid("Idempotency-Key must be a valid UUID v4");

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function calculateCreditsFromWords(wordCount: number, multiplier = 1): number {
  if (wordCount <= 0) return 0;
  return Math.ceil(wordCount / 100) * multiplier;
}

export const emailSchema = z
  .string()
  .trim()
  .min(3, "Email is required")
  .max(254, "Email is too long")
  .email("Enter a valid email address")
  .transform((val) => normalizeEmail(val));

export const passwordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(128, "Password must be at most 128 characters");

export const registerSchema = z
  .object({
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(100, "Name is too long"),
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z.string().min(1, "Please confirm your password"),
    acceptTerms: z.literal(true, {
      error: "You must accept the Terms and Privacy Policy"
    })
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"]
  });

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required").max(128, "Password is too long")
});

export const verifyEmailSchema = z.object({
  token: z.string().trim().min(16, "Verification token is required").max(256)
});

export const forgotPasswordSchema = z.object({
  email: emailSchema
});

export const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(16, "Reset token is required").max(256),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1, "Please confirm your password")
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"]
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required").max(128),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1, "Please confirm your password")
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"]
  });

export const mfaCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Enter a 6-digit authenticator code")
});

export const mfaRecoverySchema = z.object({
  recoveryCode: z
    .string()
    .trim()
    .min(8, "Recovery code is required")
    .max(32, "Invalid recovery code")
});

export const sessionIdParamSchema = z.object({
  sessionId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid session ID")
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100, "Name is too long")
});

export const planSlugParamSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9-]+$/, "Invalid plan slug")
});

export const planIdParamSchema = z.object({
  planId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid plan ID")
});

export const createPlanSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9-]+$/, "Slug must contain lowercase letters, numbers, or hyphens"),
  description: z.string().trim().min(4).max(500),
  priceInPaise: z.number().int().min(0),
  currency: z.string().trim().length(3).default("INR"),
  billingInterval: z.enum(["none", "one_time_30d", "monthly"]).default("one_time_30d"),
  durationDays: z.number().int().min(0).max(365),
  credits: z.number().int().min(0).max(1_000_000),
  wordLimit: z.number().int().min(50).max(50_000),
  maxCustomInstructionChars: z.number().int().min(0).max(5_000).default(150),
  maxDocumentVersions: z.number().int().min(1).max(100).default(5),
  features: z.array(z.string().trim().min(1).max(160)).max(20).default([]),
  isActive: z.boolean().default(true),
  isPublic: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1000).default(0)
});

export const updatePlanSchema = createPlanSchema.partial().omit({ slug: true });

export const creditHistoryQuerySchema = paginationQuerySchema.extend({
  type: z
    .enum([
      "PLAN_GRANT",
      "PROMOTIONAL_GRANT",
      "RESERVATION",
      "CONSUMPTION",
      "REFUND",
      "EXPIRATION",
      "ADMIN_ADJUSTMENT"
    ])
    .optional()
});

export const adminCreditAdjustSchema = z.object({
  userId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid user ID"),
  amount: z
    .number()
    .int()
    .refine((n) => n !== 0, "Adjustment amount cannot be zero"),
  bucket: z.enum(["plan", "promo"]).default("promo"),
  reason: z.string().trim().min(4, "Reason is required").max(300),
  idempotencyKey: z.string().min(8).max(128)
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type MfaCodeInput = z.infer<typeof mfaCodeSchema>;
export type MfaRecoveryInput = z.infer<typeof mfaRecoverySchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type CreatePlanInput = z.infer<typeof createPlanSchema>;
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;
export type CreditHistoryQuery = z.infer<typeof creditHistoryQuerySchema>;
export type AdminCreditAdjustInput = z.infer<typeof adminCreditAdjustSchema>;

export const MAX_HUMANIZATION_INPUT_CHARS = 50_000;

export function normalizeHumanizerInput(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
}

export const humanizationSettingsSchema = z.object({
  tone: z.enum(["natural", "professional", "casual", "academic"]).default("natural"),
  style: z.enum(["balanced", "conversational", "concise"]).default("balanced"),
  strength: z.enum(["light", "medium", "strong"]).default("medium")
});

export const submitHumanizationSchema = z.object({
  text: z
    .string()
    .transform((val) => normalizeHumanizerInput(val))
    .refine((val) => val.length > 0, "Text to humanize cannot be empty")
    .refine(
      (val) => val.length <= MAX_HUMANIZATION_INPUT_CHARS,
      `Text exceeds maximum allowed length of ${MAX_HUMANIZATION_INPUT_CHARS} characters`
    ),
  settings: humanizationSettingsSchema.default({
    tone: "natural",
    style: "balanced",
    strength: "medium"
  }),
  idempotencyKey: z.string().trim().min(8).max(128).optional()
});

export const jobIdParamSchema = z.object({
  jobId: z.string().trim().min(8).max(128)
});

export const humanizationHistoryQuerySchema = paginationQuerySchema.extend({
  status: z
    .enum(["PENDING", "QUEUED", "PROCESSING", "COMPLETED", "FAILED", "CANCELLED"])
    .optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional()
});

export type SubmitHumanizationInput = z.infer<typeof submitHumanizationSchema>;
export type HumanizationHistoryQuery = z.infer<typeof humanizationHistoryQuerySchema>;

export const createPaymentOrderSchema = z.object({
  planId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid plan ID"),
  idempotencyKey: z.string().trim().min(8).max(128).optional()
});

export const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().trim().min(4).max(128),
  razorpay_payment_id: z.string().trim().min(4).max(128),
  razorpay_signature: z.string().trim().min(16).max(256)
});

export const paymentIdParamSchema = z.object({
  paymentId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid payment ID")
});

export const paymentHistoryQuerySchema = paginationQuerySchema.extend({
  status: z
    .enum([
      "CREATED",
      "ORDER_CREATED",
      "PENDING",
      "AUTHORIZED",
      "CAPTURED",
      "FAILED",
      "EXPIRED",
      "CANCELLED",
      "REFUNDED",
      "PARTIALLY_REFUNDED"
    ])
    .optional()
});

export const adminPaymentsQuerySchema = paymentHistoryQuerySchema.extend({
  search: z.string().trim().max(120).optional()
});

export type CreatePaymentOrderInput = z.infer<typeof createPaymentOrderSchema>;
export type VerifyPaymentInput = z.infer<typeof verifyPaymentSchema>;
export type PaymentHistoryQuery = z.infer<typeof paymentHistoryQuerySchema>;
export type AdminPaymentsQuery = z.infer<typeof adminPaymentsQuerySchema>;

export const createDocumentSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(160),
  originalText: z.string().trim().min(1, "Original text is required").max(50_000),
  humanizedText: z.string().trim().min(1, "Humanized text is required").max(100_000),
  settings: humanizationSettingsSchema.default({
    tone: "natural",
    style: "balanced",
    strength: "medium"
  }),
  sourceJobId: z.string().trim().min(4).max(128).optional()
});

export const updateDocumentSchema = z
  .object({
    title: z.string().trim().min(1, "Title is required").max(160).optional(),
    humanizedText: z.string().trim().min(1).max(100_000).optional()
  })
  .refine((val) => val.title !== undefined || val.humanizedText !== undefined, {
    message: "At least one field must be provided"
  });

export const documentIdParamSchema = z.object({
  documentId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid document ID")
});

export const documentListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(120).optional()
});

export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;
export type DocumentListQuery = z.infer<typeof documentListQuerySchema>;

export const adminAnalyticsQuerySchema = z.object({
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  granularity: z.enum(["day", "week", "month"]).default("day")
});

export const adminUsersQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
  status: z.enum(["active", "suspended", "pending_deletion", "anonymized"]).optional(),
  role: z.enum(["user", "admin"]).optional()
});

export const adminUserIdParamSchema = z.object({
  userId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid user ID")
});

export const adminUpdateUserStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
  reason: z.string().trim().min(3, "Reason must be at least 3 characters").max(500)
});

export const adminJobsQuerySchema = paginationQuerySchema.extend({
  status: z
    .enum(["PENDING", "QUEUED", "PROCESSING", "COMPLETED", "FAILED", "CANCELLED"])
    .optional(),
  provider: z.string().trim().max(60).optional(),
  search: z.string().trim().max(120).optional()
});

export const adminAuditLogsQuerySchema = paginationQuerySchema.extend({
  action: z.string().trim().max(120).optional(),
  targetType: z.string().trim().max(60).optional(),
  actorId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid actor ID").optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional()
});

export type AdminAnalyticsQuery = z.infer<typeof adminAnalyticsQuerySchema>;
export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>;
export type AdminUpdateUserStatusInput = z.infer<typeof adminUpdateUserStatusSchema>;
export type AdminJobsQuery = z.infer<typeof adminJobsQuerySchema>;
export type AdminAuditLogsQuery = z.infer<typeof adminAuditLogsQuerySchema>;

export const notificationListQuerySchema = paginationQuerySchema.extend({
  unreadOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true")
});

export const notificationIdParamSchema = z.object({
  notificationId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid notification ID")
});

export const updateNotificationPreferencesSchema = z
  .object({
    emailProduct: z.boolean().optional(),
    emailBilling: z.boolean().optional(),
    inAppAll: z.boolean().optional()
  })
  .refine(
    (v) => v.emailProduct !== undefined || v.emailBilling !== undefined || v.inAppAll !== undefined,
    { message: "At least one preference field must be provided" }
  );

export const supportTicketCategoryEnum = z.enum([
  "account",
  "payment",
  "subscription",
  "credits",
  "humanizer",
  "technical",
  "other"
]);

export const supportTicketStatusEnum = z.enum([
  "open",
  "in_progress",
  "waiting_for_user",
  "resolved",
  "closed"
]);

export const supportTicketPriorityEnum = z.enum(["low", "normal", "high"]);

export const createSupportTicketSchema = z.object({
  category: supportTicketCategoryEnum,
  subject: z.string().trim().min(3, "Subject must be at least 3 characters").max(200),
  message: z.string().trim().min(1, "Message is required").max(5000)
});

export const supportTicketListQuerySchema = paginationQuerySchema.extend({
  status: supportTicketStatusEnum.optional()
});

export const supportTicketIdParamSchema = z.object({
  ticketId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid ticket ID")
});

export const createSupportMessageSchema = z.object({
  body: z.string().trim().min(1, "Message cannot be empty").max(5000)
});

export const adminSupportTicketsQuerySchema = paginationQuerySchema.extend({
  status: supportTicketStatusEnum.optional(),
  category: supportTicketCategoryEnum.optional(),
  assignedAdminId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid admin ID").optional(),
  search: z.string().trim().max(120).optional()
});

export const adminUpdateSupportTicketSchema = z
  .object({
    status: supportTicketStatusEnum.optional(),
    priority: supportTicketPriorityEnum.optional(),
    assignedAdminId: z
      .string()
      .regex(/^[a-fA-F0-9]{24}$/, "Invalid admin ID")
      .nullable()
      .optional(),
    reason: z.string().trim().min(3, "Reason must be at least 3 characters").max(500).optional()
  })
  .refine(
    (v) => v.status !== undefined || v.priority !== undefined || v.assignedAdminId !== undefined,
    { message: "At least one ticket update field must be provided" }
  );

export const adminCreateSupportMessageSchema = z.object({
  body: z.string().trim().min(1, "Message cannot be empty").max(5000),
  isInternalNote: z.boolean().default(false)
});

export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;
export type UpdateNotificationPreferencesInput = z.infer<
  typeof updateNotificationPreferencesSchema
>;
export type CreateSupportTicketInput = z.infer<typeof createSupportTicketSchema>;
export type SupportTicketListQuery = z.infer<typeof supportTicketListQuerySchema>;
export type CreateSupportMessageInput = z.infer<typeof createSupportMessageSchema>;
export type AdminSupportTicketsQuery = z.infer<typeof adminSupportTicketsQuerySchema>;
export type AdminUpdateSupportTicketInput = z.infer<typeof adminUpdateSupportTicketSchema>;
export type AdminCreateSupportMessageInput = z.infer<typeof adminCreateSupportMessageSchema>;

export const createDeletionRequestSchema = z.object({
  password: z.string().min(1, "Current password is required").max(128),
  confirmText: z.literal("DELETE", {
    error: 'Confirmation text must be exactly "DELETE"'
  }),
  reason: z.string().trim().max(500).optional()
});

export type CreateDeletionRequestInput = z.infer<typeof createDeletionRequestSchema>;

export * from "./disposable-emails.js";
