import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export interface RazorpayOrderCreateParams {
  amountInPaise: number;
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}

export interface RazorpayOrderResponse {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
}

export interface RazorpayPaymentResponse {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
  captured: boolean;
  amount_refunded: number;
  error_code?: string | null;
  error_description?: string | null;
}

export interface RazorpayGateway {
  isConfigured(): boolean;
  isWebhookConfigured(): boolean;
  getKeyId(): string;
  createOrder(params: RazorpayOrderCreateParams): Promise<RazorpayOrderResponse>;
  fetchPayment(paymentId: string): Promise<RazorpayPaymentResponse>;
  verifyCheckoutSignature(params: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean;
  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
}

export function constantTimeEqualHex(aHex: string, bHex: string): boolean {
  if (!aHex || !bHex || aHex.length !== bHex.length) {
    return false;
  }
  const aBuf = Buffer.from(aHex, "utf8");
  const bBuf = Buffer.from(bHex, "utf8");
  return aBuf.length === bBuf.length && timingSafeEqual(aBuf, bBuf);
}

export function verifyRazorpayCheckoutSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  if (!params.keySecret) return false;
  const expected = createHmac("sha256", params.keySecret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest("hex");
  return constantTimeEqualHex(expected, params.signature.trim());
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: Buffer;
  signature: string;
  webhookSecret: string;
}): boolean {
  if (!params.webhookSecret || !params.signature) return false;
  const expected = createHmac("sha256", params.webhookSecret)
    .update(params.rawBody)
    .digest("hex");
  return constantTimeEqualHex(expected, params.signature.trim());
}

export function deriveWebhookDedupeId(rawBody: Buffer, headerEventId?: string): string {
  const trimmed = headerEventId?.trim();
  if (trimmed) return trimmed;
  return `sha256:${createHash("sha256").update(rawBody).digest("hex")}`;
}

export interface RazorpayClientConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  baseUrl?: string;
}

export class RazorpayHttpClient implements RazorpayGateway {
  private readonly keyId: string;
  private readonly keySecret: string;
  private readonly webhookSecret: string;
  private readonly baseUrl: string;

  constructor(config: RazorpayClientConfig) {
    this.keyId = config.keyId.trim();
    this.keySecret = config.keySecret.trim();
    this.webhookSecret = config.webhookSecret.trim();
    this.baseUrl = config.baseUrl ?? "https://api.razorpay.com/v1";
  }

  isConfigured(): boolean {
    return Boolean(this.keyId && this.keySecret);
  }

  isWebhookConfigured(): boolean {
    return Boolean(this.webhookSecret);
  }

  getKeyId(): string {
    return this.keyId;
  }

  private authHeader(): string {
    return `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString("base64")}`;
  }

  async createOrder(params: RazorpayOrderCreateParams): Promise<RazorpayOrderResponse> {
    if (!this.isConfigured()) {
      throw new Error("Razorpay credentials are not configured.");
    }

    const res = await fetch(`${this.baseUrl}/orders`, {
      method: "POST",
      headers: {
        Authorization: this.authHeader(),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        amount: params.amountInPaise,
        currency: params.currency,
        receipt: params.receipt,
        notes: params.notes
      }),
      signal: AbortSignal.timeout(15_000)
    });

    if (!res.ok) {
      throw new Error(`Razorpay order creation failed with status ${res.status}`);
    }

    return (await res.json()) as RazorpayOrderResponse;
  }

  async fetchPayment(paymentId: string): Promise<RazorpayPaymentResponse> {
    if (!this.isConfigured()) {
      throw new Error("Razorpay credentials are not configured.");
    }

    const res = await fetch(`${this.baseUrl}/payments/${encodeURIComponent(paymentId)}`, {
      method: "GET",
      headers: {
        Authorization: this.authHeader()
      },
      signal: AbortSignal.timeout(15_000)
    });

    if (!res.ok) {
      throw new Error(`Razorpay payment fetch failed with status ${res.status}`);
    }

    return (await res.json()) as RazorpayPaymentResponse;
  }

  verifyCheckoutSignature(params: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean {
    return verifyRazorpayCheckoutSignature({
      ...params,
      keySecret: this.keySecret
    });
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    return verifyRazorpayWebhookSignature({
      rawBody,
      signature,
      webhookSecret: this.webhookSecret
    });
  }
}
