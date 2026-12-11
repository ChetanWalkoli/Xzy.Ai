import { randomBytes } from "node:crypto";
import {
  AuditLogModel,
  SupportMessageModel,
  SupportTicketModel,
  Types,
  UserModel,
  toSupportMessageDto,
  toSupportTicketDto,
  withMongoTransaction
} from "@xzy/database";
import type { SupportMessageDto, SupportTicketDto } from "@xzy/shared-types";
import type {
  AdminCreateSupportMessageInput,
  AdminSupportTicketsQuery,
  AdminUpdateSupportTicketInput,
  CreateSupportMessageInput,
  CreateSupportTicketInput,
  SupportTicketListQuery
} from "@xzy/validation";
import { AppError } from "../../utils/errors.js";
import type { NotificationsService } from "../notifications/notifications.service.js";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function generateTicketNumber(): string {
  return `TKT-${randomBytes(4).toString("hex").toUpperCase()}`;
}

export class SupportService {
  constructor(private readonly notificationsService?: NotificationsService) {}

  async createTicket(
    userId: Types.ObjectId,
    input: CreateSupportTicketInput
  ): Promise<{ ticket: SupportTicketDto; message: SupportMessageDto }> {
    return withMongoTransaction(async (session) => {
      const now = new Date();
      const [ticket] = await SupportTicketModel.create(
        [
          {
            userId,
            ticketNumber: generateTicketNumber(),
            category: input.category,
            subject: input.subject,
            status: "open",
            priority: "normal",
            lastMessageAt: now
          }
        ],
        { session }
      );

      const [message] = await SupportMessageModel.create(
        [
          {
            ticketId: ticket!._id,
            senderId: userId,
            senderRole: "user",
            body: input.message,
            isInternalNote: false
          }
        ],
        { session }
      );

      return {
        ticket: toSupportTicketDto(ticket!),
        message: toSupportMessageDto(message!)
      };
    });
  }

  async listUserTickets(
    userId: Types.ObjectId,
    query: SupportTicketListQuery
  ): Promise<{ tickets: SupportTicketDto[]; total: number }> {
    const filter: Record<string, unknown> = { userId };
    if (query.status) {
      filter.status = query.status;
    }

    const skip = (query.page - 1) * query.limit;
    const [tickets, total] = await Promise.all([
      SupportTicketModel.find(filter).sort({ updatedAt: -1 }).skip(skip).limit(query.limit),
      SupportTicketModel.countDocuments(filter)
    ]);

    return {
      tickets: tickets.map((t) => toSupportTicketDto(t)),
      total
    };
  }

  async getUserTicketDetail(
    userId: Types.ObjectId,
    ticketId: string
  ): Promise<{ ticket: SupportTicketDto; messages: SupportMessageDto[] }> {
    if (!Types.ObjectId.isValid(ticketId)) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found.");
    }

    const ticket = await SupportTicketModel.findOne({ _id: ticketId, userId });
    if (!ticket) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found.");
    }

    const messages = await SupportMessageModel.find({
      ticketId: ticket._id,
      isInternalNote: false
    }).sort({ createdAt: 1 });

    return {
      ticket: toSupportTicketDto(ticket),
      messages: messages.map(toSupportMessageDto)
    };
  }

  async addUserMessage(
    userId: Types.ObjectId,
    ticketId: string,
    input: CreateSupportMessageInput
  ): Promise<{ ticket: SupportTicketDto; message: SupportMessageDto }> {
    if (!Types.ObjectId.isValid(ticketId)) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found.");
    }

    return withMongoTransaction(async (session) => {
      const ticket = await SupportTicketModel.findOne({ _id: ticketId, userId }).session(session);
      if (!ticket) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found.");
      }

      if (ticket.status === "closed") {
        throw new AppError(
          409,
          "TICKET_CLOSED",
          "Closed tickets cannot receive replies. Please open a new support ticket."
        );
      }

      if (ticket.status === "waiting_for_user" || ticket.status === "resolved") {
        ticket.status = "open";
      }
      ticket.lastMessageAt = new Date();
      await ticket.save({ session });

      const [message] = await SupportMessageModel.create(
        [
          {
            ticketId: ticket._id,
            senderId: userId,
            senderRole: "user",
            body: input.body,
            isInternalNote: false
          }
        ],
        { session }
      );

      return {
        ticket: toSupportTicketDto(ticket),
        message: toSupportMessageDto(message!)
      };
    });
  }

  async listAdminTickets(query: AdminSupportTicketsQuery): Promise<{
    tickets: SupportTicketDto[];
    total: number;
  }> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.category) filter.category = query.category;
    if (query.assignedAdminId) filter.assignedAdminId = new Types.ObjectId(query.assignedAdminId);
    if (query.search?.trim()) {
      const rx = new RegExp(escapeRegex(query.search.trim()), "i");
      filter.$or = [{ ticketNumber: rx }, { subject: rx }];
    }

    const skip = (query.page - 1) * query.limit;
    const [tickets, total] = await Promise.all([
      SupportTicketModel.find(filter).sort({ updatedAt: -1 }).skip(skip).limit(query.limit),
      SupportTicketModel.countDocuments(filter)
    ]);

    const userIds = Array.from(new Set(tickets.map((t) => t.userId.toString()))).map(
      (id) => new Types.ObjectId(id)
    );
    const users =
      userIds.length > 0 ? await UserModel.find({ _id: { $in: userIds } }).select("email") : [];
    const emailMap = new Map(users.map((u) => [u._id.toString(), u.email]));

    return {
      tickets: tickets.map((t) => toSupportTicketDto(t, emailMap.get(t.userId.toString()) ?? null)),
      total
    };
  }

  async getAdminTicketDetail(
    ticketId: string
  ): Promise<{ ticket: SupportTicketDto; messages: SupportMessageDto[] }> {
    if (!Types.ObjectId.isValid(ticketId)) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found.");
    }

    const ticket = await SupportTicketModel.findById(ticketId);
    if (!ticket) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found.");
    }

    const [owner, messages] = await Promise.all([
      UserModel.findById(ticket.userId).select("email"),
      SupportMessageModel.find({ ticketId: ticket._id }).sort({ createdAt: 1 })
    ]);

    return {
      ticket: toSupportTicketDto(ticket, owner?.email ?? null),
      messages: messages.map(toSupportMessageDto)
    };
  }

  async updateAdminTicket(
    adminId: Types.ObjectId,
    ticketId: string,
    input: AdminUpdateSupportTicketInput,
    ipAddress: string | null
  ): Promise<SupportTicketDto> {
    if (!Types.ObjectId.isValid(ticketId)) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found.");
    }

    return withMongoTransaction(async (session) => {
      const ticket = await SupportTicketModel.findById(ticketId).session(session);
      if (!ticket) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found.");
      }

      const previousStatus = ticket.status;
      const isReopeningClosed =
        previousStatus === "closed" && input.status !== undefined && input.status !== "closed";

      if (isReopeningClosed && (!input.reason || input.reason.trim().length < 3)) {
        throw new AppError(
          400,
          "REASON_REQUIRED",
          "Reopening a closed ticket requires a reason of at least 3 characters."
        );
      }

      if (input.status !== undefined) ticket.status = input.status;
      if (input.priority !== undefined) ticket.priority = input.priority;
      if (input.assignedAdminId !== undefined) {
        ticket.assignedAdminId = input.assignedAdminId
          ? new Types.ObjectId(input.assignedAdminId)
          : null;
      }

      await ticket.save({ session });

      await AuditLogModel.create(
        [
          {
            actorId: adminId,
            actorRole: "admin",
            action: isReopeningClosed ? "support.ticket.reopened" : "support.ticket.updated",
            targetType: "SupportTicket",
            targetId: ticket._id.toString(),
            reason: input.reason ?? null,
            metadata: {
              ticketNumber: ticket.ticketNumber,
              previousStatus,
              newStatus: ticket.status,
              priority: ticket.priority
            },
            ipAddress
          }
        ],
        { session }
      );

      return toSupportTicketDto(ticket);
    });
  }

  async addAdminMessage(
    adminId: Types.ObjectId,
    ticketId: string,
    input: AdminCreateSupportMessageInput,
    ipAddress: string | null
  ): Promise<{ ticket: SupportTicketDto; message: SupportMessageDto }> {
    if (!Types.ObjectId.isValid(ticketId)) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found.");
    }

    const result = await withMongoTransaction(async (session) => {
      const ticket = await SupportTicketModel.findById(ticketId).session(session);
      if (!ticket) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found.");
      }

      if (!input.isInternalNote && (ticket.status === "open" || ticket.status === "in_progress")) {
        ticket.status = "waiting_for_user";
      }
      ticket.lastMessageAt = new Date();
      await ticket.save({ session });

      const [message] = await SupportMessageModel.create(
        [
          {
            ticketId: ticket._id,
            senderId: adminId,
            senderRole: "admin",
            body: input.body,
            isInternalNote: input.isInternalNote
          }
        ],
        { session }
      );

      await AuditLogModel.create(
        [
          {
            actorId: adminId,
            actorRole: "admin",
            action: input.isInternalNote ? "support.ticket.internal_note" : "support.ticket.replied",
            targetType: "SupportTicket",
            targetId: ticket._id.toString(),
            reason: null,
            metadata: {
              ticketNumber: ticket.ticketNumber,
              messageId: message!._id.toString(),
              isInternalNote: input.isInternalNote
            },
            ipAddress
          }
        ],
        { session }
      );

      return {
        ticket: toSupportTicketDto(ticket),
        message: toSupportMessageDto(message!)
      };
    });

    if (!input.isInternalNote && this.notificationsService) {
      try {
        await this.notificationsService.emitNotification({
          userId: result.ticket.userId,
          type: "support_reply",
          title: `Reply on ${result.ticket.ticketNumber}`,
          message: `Support replied to "${result.ticket.subject}".`,
          actionUrl: `/support/${result.ticket.id}`,
          dedupeKey: `sup-rep:${result.message.id}`,
          emailSubject: `New reply on support ticket ${result.ticket.ticketNumber}`,
          emailSummary: `An administrator replied to your support ticket "${result.ticket.subject}".`,
          preferenceCategory: "product"
        });
      } catch (err) {
        console.error("[support] notification emit error:", err);
      }
    }

    return result;
  }
}
