import type { Request, Response } from "express";
import {
  adminPaymentsQuerySchema,
  paginationQuerySchema,
  paymentHistoryQuerySchema,
  type CreatePaymentOrderInput,
  type VerifyPaymentInput
} from "@xzy/validation";
import { AppError } from "../../utils/errors.js";
import type { PaymentsService } from "./payments.service.js";

export class PaymentsController {
  constructor(private readonly service: PaymentsService) {}

  createOrder = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.createOrder(
      req.auth!.user,
      req.body as CreatePaymentOrderInput,
      req.header("idempotency-key")
    );
    res.status(201).json({
      success: true,
      data: result,
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  verifyCheckout = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.verifyCheckout(
      req.auth!.user._id,
      req.body as VerifyPaymentInput,
      req.ip ?? null
    );
    res.status(200).json({
      success: true,
      data: result,
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  webhook = async (req: Request, res: Response): Promise<void> => {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(JSON.stringify(req.body ?? {}), "utf8");
    const signature = req.header("x-razorpay-signature");
    const eventId = req.header("x-razorpay-event-id");

    const result = await this.service.handleWebhook(rawBody, signature, eventId);
    res.status(200).json({
      success: true,
      data: result,
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const payment = await this.service.getPaymentById(
      req.auth!.user._id,
      String(req.params.paymentId)
    );
    res.status(200).json({
      success: true,
      data: { payment },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  getStatusById = async (req: Request, res: Response): Promise<void> => {
    const payment = await this.service.getPaymentById(
      req.auth!.user._id,
      String(req.params.paymentId)
    );
    res.status(200).json({
      success: true,
      data: {
        id: payment.id,
        status: payment.status,
        fulfillmentStatus: payment.fulfillmentStatus,
        planActivatedAt: payment.planActivatedAt
      },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  listHistory = async (req: Request, res: Response): Promise<void> => {
    const parsed = paymentHistoryQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid payment history query parameters.",
        parsed.error.issues.map((i) => ({ field: i.path.join(".") || undefined, message: i.message }))
      );
    }

    const { payments, total } = await this.service.listUserPayments(
      req.auth!.user._id,
      parsed.data
    );
    res.status(200).json({
      success: true,
      data: { payments },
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

  listAdmin = async (req: Request, res: Response): Promise<void> => {
    const parsed = adminPaymentsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid admin payments query.");
    }

    const { payments, total } = await this.service.listPaymentsAdmin(parsed.data);
    res.status(200).json({
      success: true,
      data: { payments },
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

  getAdminById = async (req: Request, res: Response): Promise<void> => {
    const payment = await this.service.getPaymentAdmin(String(req.params.paymentId));
    res.status(200).json({
      success: true,
      data: { payment },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  listWebhookEventsAdmin = async (req: Request, res: Response): Promise<void> => {
    const parsed = paginationQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid pagination query.");
    }

    const { events, total } = await this.service.listWebhookEventsAdmin(parsed.data);
    res.status(200).json({
      success: true,
      data: { events },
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
