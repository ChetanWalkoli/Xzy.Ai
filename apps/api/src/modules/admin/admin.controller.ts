import type { Request, Response } from "express";
import {
  adminAnalyticsQuerySchema,
  adminAuditLogsQuerySchema,
  adminJobsQuerySchema,
  adminUsersQuerySchema,
  type AdminUpdateUserStatusInput
} from "@xzy/validation";
import { AppError } from "../../utils/errors.js";
import type { AdminService } from "./admin.service.js";

export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  getOverview = async (_req: Request, res: Response): Promise<void> => {
    const overview = await this.adminService.getOverview();
    res.status(200).json({
      success: true,
      data: overview,
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  getAnalytics = async (req: Request, res: Response): Promise<void> => {
    const parsed = adminAnalyticsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid analytics query parameters.");
    }
    const analytics = await this.adminService.getAnalytics(parsed.data);
    res.status(200).json({
      success: true,
      data: analytics,
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  listUsers = async (req: Request, res: Response): Promise<void> => {
    const parsed = adminUsersQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid users query parameters.");
    }
    const { users, total } = await this.adminService.listUsers(parsed.data);
    res.status(200).json({
      success: true,
      data: { users },
      meta: {
        requestId: String(res.locals.requestId),
        pagination: {
          page: parsed.data.page,
          limit: parsed.data.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / parsed.data.limit))
        }
      }
    });
  };

  getUserDetail = async (req: Request, res: Response): Promise<void> => {
    const detail = await this.adminService.getUserDetail(String(req.params.userId));
    res.status(200).json({
      success: true,
      data: detail,
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  updateUserStatus = async (req: Request, res: Response): Promise<void> => {
    const user = await this.adminService.updateUserStatus(
      req.auth!.user._id,
      String(req.params.userId),
      req.body as AdminUpdateUserStatusInput,
      req.ip ?? null
    );
    res.status(200).json({
      success: true,
      data: { user },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  listJobs = async (req: Request, res: Response): Promise<void> => {
    const parsed = adminJobsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid jobs query parameters.");
    }
    const { jobs, total } = await this.adminService.listJobs(parsed.data);
    res.status(200).json({
      success: true,
      data: { jobs },
      meta: {
        requestId: String(res.locals.requestId),
        pagination: {
          page: parsed.data.page,
          limit: parsed.data.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / parsed.data.limit))
        }
      }
    });
  };

  listAuditLogs = async (req: Request, res: Response): Promise<void> => {
    const parsed = adminAuditLogsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid audit logs query parameters.");
    }
    const { logs, total } = await this.adminService.listAuditLogs(parsed.data);
    res.status(200).json({
      success: true,
      data: { logs },
      meta: {
        requestId: String(res.locals.requestId),
        pagination: {
          page: parsed.data.page,
          limit: parsed.data.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / parsed.data.limit))
        }
      }
    });
  };
}
