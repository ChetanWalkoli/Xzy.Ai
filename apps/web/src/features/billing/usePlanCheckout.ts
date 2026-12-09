import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { PlanDto } from "@xzy/shared-types";
import { ApiClientError } from "../../lib/api-client";
import { billingApi } from "./billing.api";
import { openRazorpayCheckout } from "./razorpay-checkout";

export type CheckoutPhase =
  | "idle"
  | "creating_order"
  | "checkout_opened"
  | "verifying"
  | "success"
  | "failed"
  | "pending_verification"
  | "cancelled";

export function usePlanCheckout(user?: { name: string; email: string | null }) {
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<CheckoutPhase>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [activePlanId, setActivePlanId] = useState<string | null>(null);

  async function startCheckout(plan: PlanDto): Promise<void> {
    setActivePlanId(plan.id);
    setPhase("creating_order");
    setMessage("Creating payment order...");

    try {
      const idempotencyKey = crypto.randomUUID();
      const order = await billingApi.createPaymentOrder(plan.id, idempotencyKey);

      setPhase("checkout_opened");
      setMessage("Complete payment in Razorpay Checkout...");

      const outcome = await openRazorpayCheckout({
        keyId: order.razorpayKeyId,
        orderId: order.razorpayOrderId,
        amountInPaise: order.amountInPaise,
        currency: order.currency,
        planName: plan.name,
        userName: user?.name,
        userEmail: user?.email
      });

      if (outcome.status === "dismissed") {
        setPhase("cancelled");
        setMessage(
          "Checkout closed. If you completed payment, your plan will activate once verification arrives."
        );
        await queryClient.invalidateQueries({ queryKey: ["payments"] });
        return;
      }

      if (outcome.status === "failed") {
        setPhase("failed");
        setMessage(outcome.description);
        await queryClient.invalidateQueries({ queryKey: ["payments"] });
        return;
      }

      setPhase("verifying");
      setMessage("Verifying payment with server...");

      const verified = await billingApi.verifyPayment(outcome.payload);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["billing"] }),
        queryClient.invalidateQueries({ queryKey: ["credits"] }),
        queryClient.invalidateQueries({ queryKey: ["payments"] })
      ]);

      setPhase("success");
      setMessage(
        `Payment ${verified.payment.status.toLowerCase()}. ${plan.name} plan and ${plan.credits.toLocaleString()} credits activated.`
      );
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === "PAYMENT_NOT_CAPTURED" || err.code === "PAYMENT_PENDING") {
          setPhase("pending_verification");
          setMessage(err.message);
          await queryClient.invalidateQueries({ queryKey: ["payments"] });
          return;
        }
        setPhase("failed");
        setMessage(err.message);
        return;
      }
      setPhase("failed");
      setMessage(err instanceof Error ? err.message : "Checkout failed.");
    } finally {
      setActivePlanId(null);
    }
  }

  return {
    phase,
    message,
    activePlanId,
    isBusy: phase === "creating_order" || phase === "checkout_opened" || phase === "verifying",
    startCheckout
  };
}
