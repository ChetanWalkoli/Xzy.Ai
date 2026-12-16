import { randomUUID } from "node:crypto";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import { API_ROUTES, API_V1_PREFIX } from "@xzy/api-contracts";
import { CreditServiceError } from "@xzy/database";
import { RazorpayHttpClient, type RazorpayGateway } from "@xzy/integrations";
import type {
  AccountDeletionJobPayload,
  EmailJobPayload,
  HumanizationJobPayload,
  PlanExpiryReminderPayload
} from "@xzy/queues";
import type { ApiErrorResponse, HealthStatusData } from "@xzy/shared-types";
import { createCsrfMiddleware, createOriginValidationMiddleware } from "./middleware/csrf.js";
import { createRateLimiter, type RateLimitStore } from "./middleware/rate-limit.js";
import type { TrustProxySetting } from "./config/env.js";
import { AuthController, type CookieConfig } from "./modules/auth/auth.controller.js";
import { createAuthRouter, type AuthRateLimitConfig } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { createUsersRouter } from "./modules/users/users.routes.js";
import { AdminService } from "./modules/admin/admin.service.js";
import { AdminController } from "./modules/admin/admin.controller.js";
import { createAdminRouter, type AdminRateLimitConfig } from "./modules/admin/admin.routes.js";
import { CreditsService } from "./modules/credits/credits.service.js";
import { CreditsController } from "./modules/credits/credits.controller.js";
import { createCreditsRouter } from "./modules/credits/credits.routes.js";
import { PlansService } from "./modules/plans/plans.service.js";
import { PlansController } from "./modules/plans/plans.controller.js";
import { createPlansRouter } from "./modules/plans/plans.routes.js";
import { createBillingRouter } from "./modules/billing/billing.routes.js";
import { HumanizationsService } from "./modules/humanizations/humanizations.service.js";
import { HumanizationsController } from "./modules/humanizations/humanizations.controller.js";
import { createHumanizationsRouter } from "./modules/humanizations/humanizations.routes.js";
import { PaymentFulfillmentService } from "./modules/payments/payment-fulfillment.service.js";
import { PaymentsService } from "./modules/payments/payments.service.js";
import { PaymentsController } from "./modules/payments/payments.controller.js";
import { createPaymentsRouter } from "./modules/payments/payments.routes.js";
import { DocumentsService } from "./modules/documents/documents.service.js";
import { DocumentsController } from "./modules/documents/documents.controller.js";
import { createDocumentsRouter } from "./modules/documents/documents.routes.js";
import { DashboardService } from "./modules/dashboard/dashboard.service.js";
import { DashboardController } from "./modules/dashboard/dashboard.controller.js";
import { createDashboardRouter } from "./modules/dashboard/dashboard.routes.js";
import { NotificationsService } from "./modules/notifications/notifications.service.js";
import { NotificationsController } from "./modules/notifications/notifications.controller.js";
import { createNotificationsRouter } from "./modules/notifications/notifications.routes.js";
import { SupportService } from "./modules/support/support.service.js";
import { SupportController } from "./modules/support/support.controller.js";
import { createSupportRouter } from "./modules/support/support.routes.js";
import { PrivacyService } from "./modules/privacy/privacy.service.js";
import { PrivacyController } from "./modules/privacy/privacy.controller.js";
import { createPrivacyRouter } from "./modules/privacy/privacy.routes.js";
import type { Argon2Options } from "./utils/crypto.js";
import { AppError, asyncHandler } from "./utils/errors.js";
import { captureApiException } from "./utils/sentry.js";

export interface HealthDependencies {
  checkDb: () => Promise<boolean>;
  checkRedis: () => Promise<boolean>;
}

export interface CreateAppOptions {
  environment: string;
  webBaseUrl: string;
  allowedOrigins: string[];
  sessionTtlHours: number;
  cookieConfig: CookieConfig;
  argon2: Argon2Options;
  mfaEncryptionKey: string;
  rateLimitStore: RateLimitStore;
  enqueueEmail: (payload: EmailJobPayload) => Promise<void>;
  enqueueHumanization?: (payload: HumanizationJobPayload) => Promise<void>;
  enqueuePlanExpiry?: (payload: PlanExpiryReminderPayload, delayMs: number) => Promise<void>;
  enqueueAccountDeletion?: (payload: AccountDeletionJobPayload) => Promise<void>;
  razorpay?: RazorpayGateway;
  healthDeps: HealthDependencies;
  creditRolloverEnabled?: boolean;
  trustProxy?: TrustProxySetting;
  globalRateLimit?: { windowSeconds: number; maxRequests: number };
  adminRateLimit?: AdminRateLimitConfig;
  authRateLimit?: AuthRateLimitConfig;
  blockDisposableEmails?: boolean;
  extraDisposableEmailDomains?: string[];
}

export function createApp(options: CreateAppOptions): Express {
  const app = express();
  app.set("trust proxy", options.trustProxy ?? false);

  const creditsService = new CreditsService({
    creditRolloverEnabled: options.creditRolloverEnabled ?? false
  });
  const plansService = new PlansService(creditsService);
  const razorpay: RazorpayGateway =
    options.razorpay ??
    new RazorpayHttpClient({ keyId: "", keySecret: "", webhookSecret: "" });
  const notificationsService = new NotificationsService(
    options.enqueueEmail,
    options.enqueuePlanExpiry
  );
  const notificationsController = new NotificationsController(notificationsService);
  const supportService = new SupportService(notificationsService);
  const supportController = new SupportController(supportService);
  const privacyService = new PrivacyService(options.enqueueAccountDeletion);
  const privacyController = new PrivacyController(privacyService, options.cookieConfig);
  const fulfillmentService = new PaymentFulfillmentService(plansService, notificationsService);
  const paymentsService = new PaymentsService(razorpay, fulfillmentService);
  const paymentsController = new PaymentsController(paymentsService);
  const documentsService = new DocumentsService();
  const documentsController = new DocumentsController(documentsService);
  const dashboardService = new DashboardService(creditsService);
  const dashboardController = new DashboardController(dashboardService);

  app.use(helmet());
  app.use(
    cors({
      origin: options.allowedOrigins,
      credentials: true,
      exposedHeaders: ["Content-Disposition"]
    })
  );

  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = req.header("x-request-id") ?? `req_${randomUUID()}`;
    res.locals.requestId = requestId;
    res.setHeader("x-request-id", requestId);
    next();
  });

  // Mount Razorpay webhook BEFORE express.json(), Origin, and CSRF middleware
  // so signature verification runs on exact raw HTTP request bytes.
  app.post(
    [API_ROUTES.payments.webhook, API_ROUTES.webhooks.razorpay],
    express.raw({ type: "application/json", limit: "1mb" }),
    asyncHandler(paymentsController.webhook)
  );

  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.use(createOriginValidationMiddleware(options.allowedOrigins));
  app.use(createCsrfMiddleware());

  app.get(API_ROUTES.health, async (_req: Request, res: Response) => {
    const [dbUp, redisUp] = await Promise.all([
      options.healthDeps.checkDb(),
      options.healthDeps.checkRedis()
    ]);

    const healthy = dbUp && redisUp;
    const data: HealthStatusData = {
      status: healthy ? "ok" : "degraded",
      service: "@xzy/api",
      environment: options.environment,
      timestamp: new Date().toISOString(),
      dependencies: {
        db: dbUp ? "up" : "down",
        redis: redisUp ? "up" : "down"
      }
    };

    res.status(healthy ? 200 : 503).json({
      success: true,
      data,
      meta: { requestId: String(res.locals.requestId) }
    });
  });

  // SEC-03: Global API IP rate limit mounted AFTER /health and Razorpay webhooks.
  const globalRateCfg = options.globalRateLimit ?? { windowSeconds: 60, maxRequests: 120 };
  app.use(
    API_V1_PREFIX,
    createRateLimiter({
      store: options.rateLimitStore,
      prefix: "global",
      windowSeconds: globalRateCfg.windowSeconds,
      maxRequests: globalRateCfg.maxRequests,
      skip: (req) => req.method === "OPTIONS"
    })
  );

  const creditsController = new CreditsController(creditsService);
  const plansController = new PlansController(plansService, () => razorpay.isConfigured());
  const humanizationsService = new HumanizationsService({
    creditsService,
    plansService,
    enqueueHumanization: options.enqueueHumanization ?? (async () => {})
  });
  const humanizationsController = new HumanizationsController(humanizationsService);

  const authService = new AuthService({
    webBaseUrl: options.webBaseUrl,
    sessionTtlHours: options.sessionTtlHours,
    argon2: options.argon2,
    mfaEncryptionKey: options.mfaEncryptionKey,
    enqueueEmail: options.enqueueEmail,
    blockDisposableEmails: options.blockDisposableEmails ?? true,
    extraDisposableEmailDomains: options.extraDisposableEmailDomains ?? [],
    onUserRegistered: async (userId) => {
      try {
        await plansService.activateFreePlan(userId, "registration");
      } catch (err) {
        if (err instanceof AppError && err.code === "FREE_PLAN_UNAVAILABLE") {
          // continue to welcome notification
        } else {
          throw err;
        }
      }
      try {
        await notificationsService.emitNotification({
          userId: userId.toString(),
          type: "welcome",
          title: "Welcome to xzy.ai",
          message: "Your account is ready. Verify your email to start humanizing text.",
          actionUrl: "/humanizer",
          dedupeKey: `welcome:${userId.toString()}`,
          preferenceCategory: "product"
        });
      } catch (err) {
        console.error("[auth] welcome notification error:", err);
      }
    }
  });
  const authController = new AuthController(authService, options.cookieConfig);

  app.use(
    `${API_V1_PREFIX}/auth`,
    createAuthRouter(authController, options.rateLimitStore, options.authRateLimit)
  );
  app.use(`${API_V1_PREFIX}/users`, createUsersRouter());
  app.use(`${API_V1_PREFIX}/plans`, createPlansRouter(plansController));
  app.use(
    `${API_V1_PREFIX}/billing`,
    createBillingRouter(plansController, options.rateLimitStore)
  );
  app.use(`${API_V1_PREFIX}/credits`, createCreditsRouter(creditsController));
  app.use(
    `${API_V1_PREFIX}/humanizations`,
    createHumanizationsRouter(humanizationsController, options.rateLimitStore)
  );
  app.use(
    `${API_V1_PREFIX}/payments`,
    createPaymentsRouter(paymentsController, options.rateLimitStore)
  );
  app.use(
    `${API_V1_PREFIX}/documents`,
    createDocumentsRouter(documentsController, options.rateLimitStore)
  );
  app.use(`${API_V1_PREFIX}/dashboard`, createDashboardRouter(dashboardController));
  app.use(`${API_V1_PREFIX}/notifications`, createNotificationsRouter(notificationsController));
  app.use(
    `${API_V1_PREFIX}/support`,
    createSupportRouter(supportController, options.rateLimitStore)
  );
  app.use(
    `${API_V1_PREFIX}/privacy`,
    createPrivacyRouter(privacyController, options.rateLimitStore)
  );
  const adminService = new AdminService();
  const adminController = new AdminController(adminService);

  app.use(
    `${API_V1_PREFIX}/admin`,
    createAdminRouter(
      plansController,
      creditsController,
      paymentsController,
      adminController,
      supportController,
      options.rateLimitStore,
      options.adminRateLimit
    )
  );

  app.use((_req: Request, res: Response) => {
    const payload: ApiErrorResponse = {
      success: false,
      error: {
        code: "NOT_FOUND",
        message: "The requested resource was not found."
      },
      meta: { requestId: String(res.locals.requestId) }
    };
    res.status(404).json(payload);
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError || err instanceof CreditServiceError) {
      const details = err instanceof AppError ? err.details : undefined;
      const payload: ApiErrorResponse = {
        success: false,
        error: {
          code: err.code,
          message: err.message,
          ...(details ? { details } : {})
        },
        meta: { requestId: String(res.locals.requestId) }
      };
      res.status(err.statusCode).json(payload);
      return;
    }

    const message = err instanceof Error ? err.message : "Internal server error";
    captureApiException(err, {
      requestId: String(res.locals.requestId),
      method: _req.method,
      path: _req.path
    });
    const payload: ApiErrorResponse = {
      success: false,
      error: {
        code: "INTERNAL_ERROR",
        message: options.environment === "production" ? "Internal server error" : message
      },
      meta: { requestId: String(res.locals.requestId) }
    };
    res.status(500).json(payload);
  });

  return app;
}
