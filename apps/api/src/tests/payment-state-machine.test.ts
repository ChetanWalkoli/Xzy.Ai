import { describe, expect, it } from "vitest";
import {
  canTransitionPaymentStatus,
  isCapturedOrRefundedStatus,
  isTerminalPaymentStatus
} from "../modules/payments/payment-state-machine.js";

describe("Payment State Machine", () => {
  it("allows valid forward transitions", () => {
    expect(canTransitionPaymentStatus("CREATED", "ORDER_CREATED")).toBe(true);
    expect(canTransitionPaymentStatus("ORDER_CREATED", "PENDING")).toBe(true);
    expect(canTransitionPaymentStatus("PENDING", "AUTHORIZED")).toBe(true);
    expect(canTransitionPaymentStatus("AUTHORIZED", "CAPTURED")).toBe(true);
    expect(canTransitionPaymentStatus("CAPTURED", "PARTIALLY_REFUNDED")).toBe(true);
    expect(canTransitionPaymentStatus("PARTIALLY_REFUNDED", "REFUNDED")).toBe(true);
  });

  it("prevents captured payments from downgrading to authorized or failed", () => {
    expect(canTransitionPaymentStatus("CAPTURED", "AUTHORIZED")).toBe(false);
    expect(canTransitionPaymentStatus("CAPTURED", "FAILED")).toBe(false);
    expect(canTransitionPaymentStatus("CAPTURED", "PENDING")).toBe(false);
  });

  it("allows out-of-order FAILED -> CAPTURED recovery while blocking EXPIRED and CANCELLED", () => {
    expect(canTransitionPaymentStatus("FAILED", "CAPTURED")).toBe(true);
    expect(canTransitionPaymentStatus("EXPIRED", "CAPTURED")).toBe(false);
    expect(canTransitionPaymentStatus("CANCELLED", "CAPTURED")).toBe(false);
    expect(isTerminalPaymentStatus("EXPIRED")).toBe(true);
    expect(isTerminalPaymentStatus("CANCELLED")).toBe(true);
    expect(isTerminalPaymentStatus("REFUNDED")).toBe(true);
    expect(isCapturedOrRefundedStatus("CAPTURED")).toBe(true);
  });
});
