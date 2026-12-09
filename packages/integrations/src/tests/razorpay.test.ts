import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  constantTimeEqualHex,
  deriveWebhookDedupeId,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature
} from "../razorpay.js";

describe("Razorpay signature & dedupe utilities", () => {
  it("verifies valid checkout HMAC-SHA256 signatures and rejects invalid ones", () => {
    const keySecret = "test_secret_123";
    const orderId = "order_ABC123";
    const paymentId = "pay_XYZ789";

    const validSig = createHmac("sha256", keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest("hex");

    expect(
      verifyRazorpayCheckoutSignature({ orderId, paymentId, signature: validSig, keySecret })
    ).toBe(true);

    expect(
      verifyRazorpayCheckoutSignature({
        orderId,
        paymentId,
        signature: "0".repeat(validSig.length),
        keySecret
      })
    ).toBe(false);

    expect(
      verifyRazorpayCheckoutSignature({ orderId, paymentId, signature: validSig, keySecret: "" })
    ).toBe(false);
  });

  it("verifies raw-body webhook signatures and rejects modified payloads", () => {
    const webhookSecret = "whsec_test_999";
    const rawBody = Buffer.from(JSON.stringify({ event: "payment.captured", id: "evt_1" }), "utf8");
    const sig = createHmac("sha256", webhookSecret).update(rawBody).digest("hex");

    expect(verifyRazorpayWebhookSignature({ rawBody, signature: sig, webhookSecret })).toBe(true);

    const tamperedBody = Buffer.from(
      JSON.stringify({ event: "payment.captured", id: "evt_2" }),
      "utf8"
    );
    expect(verifyRazorpayWebhookSignature({ rawBody: tamperedBody, signature: sig, webhookSecret })).toBe(
      false
    );
  });

  it("performs constant-time hex comparison and derives fallback webhook dedupe IDs", () => {
    expect(constantTimeEqualHex("abcd", "abcd")).toBe(true);
    expect(constantTimeEqualHex("abcd", "abce")).toBe(false);
    expect(constantTimeEqualHex("abcd", "abc")).toBe(false);

    const raw = Buffer.from('{"event":"order.paid"}', "utf8");
    expect(deriveWebhookDedupeId(raw, "evt_header_1")).toBe("evt_header_1");
    expect(deriveWebhookDedupeId(raw)).toMatch(/^sha256:[a-f0-9]{64}$/);
  });
});
