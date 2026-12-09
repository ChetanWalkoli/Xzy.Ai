export interface RazorpaySuccessPayload {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayInstance {
  open(): void;
  on(event: string, cb: (response: { error?: { description?: string } }) => void): void;
}

export interface RazorpayConstructor {
  new (options: Record<string, unknown>): RazorpayInstance;
}

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

export async function loadRazorpayScript(): Promise<RazorpayConstructor> {
  if (window.Razorpay) {
    return window.Razorpay;
  }

  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Failed to load Razorpay Checkout.")), {
        once: true
      });
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Razorpay Checkout."));
    document.head.appendChild(script);
  });

  if (!window.Razorpay) {
    throw new Error("Razorpay Checkout SDK did not initialize.");
  }

  return window.Razorpay;
}

export type CheckoutOutcome =
  | { status: "verified_input"; payload: RazorpaySuccessPayload }
  | { status: "dismissed" }
  | { status: "failed"; description: string };

export async function openRazorpayCheckout(params: {
  keyId: string;
  orderId: string;
  amountInPaise: number;
  currency: string;
  planName: string;
  userName?: string;
  userEmail?: string | null;
}): Promise<CheckoutOutcome> {
  const Razorpay = await loadRazorpayScript();

  return new Promise<CheckoutOutcome>((resolve) => {
    let settled = false;

    const rzp = new Razorpay({
      key: params.keyId,
      amount: params.amountInPaise,
      currency: params.currency,
      name: "xzy.ai",
      description: `${params.planName} — 30-day prepaid plan`,
      order_id: params.orderId,
      prefill: {
        name: params.userName ?? "",
        email: params.userEmail ?? ""
      },
      handler: (response: RazorpaySuccessPayload) => {
        if (settled) return;
        settled = true;
        resolve({ status: "verified_input", payload: response });
      },
      modal: {
        ondismiss: () => {
          if (settled) return;
          settled = true;
          resolve({ status: "dismissed" });
        }
      }
    });

    rzp.on("payment.failed", (resp) => {
      if (settled) return;
      settled = true;
      resolve({
        status: "failed",
        description: resp?.error?.description ?? "Payment failed in Razorpay Checkout."
      });
    });

    rzp.open();
  });
}
