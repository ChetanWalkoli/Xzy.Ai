import type { NextFunction, Request, Response } from "express";
import type { ZodTypeAny } from "zod";
import { AppError } from "../utils/errors.js";

export function validateBody<T extends ZodTypeAny>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      next(
        new AppError(
          400,
          "VALIDATION_ERROR",
          "Request validation failed.",
          result.error.issues.map((issue) => ({
            field: issue.path.join(".") || undefined,
            message: issue.message
          }))
        )
      );
      return;
    }
    req.body = result.data;
    next();
  };
}

export function validateParams<T extends ZodTypeAny>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      next(
        new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid route parameters.",
          result.error.issues.map((issue) => ({
            field: issue.path.join(".") || undefined,
            message: issue.message
          }))
        )
      );
      return;
    }
    req.params = result.data as Record<string, string>;
    next();
  };
}
