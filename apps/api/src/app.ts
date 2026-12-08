import { randomUUID } from "node:crypto";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import { API_ROUTES } from "@xzy/api-contracts";
import type { ApiErrorResponse, HealthStatusData } from "@xzy/shared-types";

export interface HealthDependencies {
  checkDb: () => Promise<boolean>;
  checkRedis: () => Promise<boolean>;
}

export interface CreateAppOptions {
  environment: string;
  allowedOrigins: string[];
  healthDeps: HealthDependencies;
}

export function createApp(options: CreateAppOptions): Express {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: options.allowedOrigins,
      credentials: true
    })
  );
  app.use(express.json({ limit: "1mb" }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = req.header("x-request-id") ?? `req_${randomUUID()}`;
    res.locals.requestId = requestId;
    res.setHeader("x-request-id", requestId);
    next();
  });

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
    const message = err instanceof Error ? err.message : "Internal server error";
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
