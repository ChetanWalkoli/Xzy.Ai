import type { PaymentStatus } from "@xzy/shared-types";

const ALLOWED_TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  CREATED: ["ORDER_CREATED", "PENDING", "AUTHORIZED", "CAPTURED", "FAILED", "EXPIRED", "CANCELLED"],
  ORDER_CREATED: ["PENDING", "AUTHORIZED", "CAPTURED", "FAILED", "EXPIRED", "CANCELLED"],
  PENDING: ["AUTHORIZED", "CAPTURED", "FAILED", "EXPIRED", "CANCELLED"],
  AUTHORIZED: ["CAPTURED", "FAILED", "EXPIRED", "CANCELLED"],
  CAPTURED: ["PARTIALLY_REFUNDED", "REFUNDED"],
  FAILED: ["CAPTURED"],
  EXPIRED: [],
  CANCELLED: [],
  PARTIALLY_REFUNDED: ["PARTIALLY_REFUNDED", "REFUNDED"],
  REFUNDED: []
};

export function canTransitionPaymentStatus(
  from: PaymentStatus,
  to: PaymentStatus
): boolean {
  if (from === to) {
    return true;
  }
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function isTerminalPaymentStatus(status: PaymentStatus): boolean {
  return status === "EXPIRED" || status === "CANCELLED" || status === "REFUNDED";
}

export function isCapturedOrRefundedStatus(status: PaymentStatus): boolean {
  return status === "CAPTURED" || status === "PARTIALLY_REFUNDED" || status === "REFUNDED";
}
