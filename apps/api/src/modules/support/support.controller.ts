import type { Request, Response } from "express";
import {
  adminSupportTicketsQuerySchema,
  supportTicketListQuerySchema,
  type AdminCreateSupportMessageInput,
  type AdminUpdateSupportTicketInput,
  type CreateSupportMessageInput,
  type CreateSupportTicketInput
} from "@xzy/validation";
import { AppError } from "../../utils/errors.js";
import type { SupportService } from "./support.service.js";

export class SupportController {
  constructor(private readonly service: SupportService) {}

  createUserTicket = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.createTicket(
      req.auth!.user._id,
      req.body as CreateSupportTicketInput
    );
    res.status(201).json({
      success: true,
      data: result,
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  listUserTickets = async (req: Request, res: Response): Promise<void> => {
    const parsed = supportTicketListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid support tickets query.");
    }
    const { tickets, total } = await this.service.listUserTickets(
      req.auth!.user._id,
      parsed.data
    );
    res.status(200).json({
      success: true,
      data: { tickets },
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

  getUserTicketDetail = async (req: Request, res: Response): Promise<void> => {
    const detail = await this.service.getUserTicketDetail(
      req.auth!.user._id,
      String(req.params.ticketId)
    );
    res.status(200).json({
      success: true,
      data: detail,
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  addUserMessage = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.addUserMessage(
      req.auth!.user._id,
      String(req.params.ticketId),
      req.body as CreateSupportMessageInput
    );
    res.status(201).json({
      success: true,
      data: result,
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  listAdminTickets = async (req: Request, res: Response): Promise<void> => {
    const parsed = adminSupportTicketsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid admin support tickets query.");
    }
    const { tickets, total } = await this.service.listAdminTickets(parsed.data);
    res.status(200).json({
      success: true,
      data: { tickets },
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

  getAdminTicketDetail = async (req: Request, res: Response): Promise<void> => {
    const detail = await this.service.getAdminTicketDetail(String(req.params.ticketId));
    res.status(200).json({
      success: true,
      data: detail,
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  updateAdminTicket = async (req: Request, res: Response): Promise<void> => {
    const ticket = await this.service.updateAdminTicket(
      req.auth!.user._id,
      String(req.params.ticketId),
      req.body as AdminUpdateSupportTicketInput,
      req.ip ?? null
    );
    res.status(200).json({
      success: true,
      data: { ticket },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  addAdminMessage = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.addAdminMessage(
      req.auth!.user._id,
      String(req.params.ticketId),
      req.body as AdminCreateSupportMessageInput,
      req.ip ?? null
    );
    res.status(201).json({
      success: true,
      data: result,
      meta: { requestId: String(res.locals.requestId) }
    });
  };
}
