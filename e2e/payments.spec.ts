import { expect, test } from "@playwright/test";

test.describe("Phase 5 Razorpay Checkout & Billing E2E", () => {
  test("supports Razorpay checkout success, failure, dismissal, and payment history", async ({
    page,
    request
  }) => {
    const uniqueEmail = `phase5.e2e.${Date.now()}@example.com`;
    const password = "E2EPhase5Password123!";

    // Clear Mailpit before starting
    await request.delete("http://127.0.0.1:8025/api/v1/messages");

    // 1. Register user
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Phase5 Payer");
    await page.getByLabel("Email").fill(uniqueEmail);
    await page.getByLabel("Password (min 10 characters)").fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("status")).toContainText(uniqueEmail);

    // 2. Verify email from Mailpit link
    let verifyLink = "";
    for (let i = 0; i < 15; i += 1) {
      const msgsRes = await request.get("http://127.0.0.1:8025/api/v1/messages");
      const msgsJson = (await msgsRes.json()) as {
        messages?: Array<{ ID: string; To?: Array<{ Address?: string }> }>;
      };
      const match = msgsJson.messages?.find((m) =>
        m.To?.some((t) => t.Address?.toLowerCase() === uniqueEmail.toLowerCase())
      );
      if (match) {
        const msgRes = await request.get(`http://127.0.0.1:8025/api/v1/message/${match.ID}`);
        const msgJson = (await msgRes.json()) as { Text?: string; HTML?: string };
        const body = msgJson.Text || msgJson.HTML || "";
        const linkMatch = body.match(/https?:\/\/[^\s"'<>]+\/verify-email\?token=[^\s"'<>]+/);
        if (linkMatch) {
          verifyLink = linkMatch[0];
          break;
        }
      }
      await page.waitForTimeout(300);
    }
    expect(verifyLink).toBeTruthy();
    await page.goto(verifyLink);
    await expect(page.getByRole("status")).toBeVisible();

    // 3. Log in
    await page.goto("/login");
    await page.getByLabel("Email").fill(uniqueEmail);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/security$/);

    // 4. Stub window.Razorpay and intercept payment endpoints (without calling live Razorpay)
    await page.addInitScript(() => {
      (window as unknown as { __rzpMode?: string }).__rzpMode = "success";
      (window as unknown as { Razorpay?: unknown }).Razorpay = function MockRazorpay(options: {
        order_id: string;
        handler: (res: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => void;
        modal?: { ondismiss?: () => void };
      }) {
        let failHandler: ((err: { error?: { description?: string } }) => void) | undefined;
        return {
          on(event: string, cb: (err: { error?: { description?: string } }) => void) {
            if (event === "payment.failed") {
              failHandler = cb;
            }
          },
          open() {
            const mode = (window as unknown as { __rzpMode?: string }).__rzpMode ?? "success";
            setTimeout(() => {
              if (mode === "success") {
                options.handler({
                  razorpay_order_id: options.order_id,
                  razorpay_payment_id: "pay_e2e_mock_1",
                  razorpay_signature: "sig_e2e_mock_1"
                });
              } else if (mode === "fail" && failHandler) {
                failHandler({ error: { description: "Simulated card decline" } });
              } else if (mode === "dismiss" && options.modal?.ondismiss) {
                options.modal.ondismiss();
              }
            }, 30);
          }
        };
      };
    });

    await page.route("**/api/v1/plans", async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as {
        success: boolean;
        data: { plans: unknown[]; paymentsConfigured: boolean };
        meta: unknown;
      };
      json.data.paymentsConfigured = true;
      await route.fulfill({ response, json });
    });

    const mockPaymentRecord = {
      id: "65f000000000000000000001",
      internalOrderId: "ord_e2e_1",
      razorpayOrderId: "order_e2e_mock_1",
      razorpayPaymentId: "pay_e2e_mock_1",
      amountInPaise: 29900,
      currency: "INR",
      status: "CAPTURED",
      checkoutSignatureVerified: true,
      refundedAmountInPaise: 0,
      planSnapshot: {
        name: "Pro",
        slug: "pro",
        priceInPaise: 29900,
        currency: "INR",
        durationDays: 30,
        credits: 1000,
        wordLimit: 2500
      },
      paymentCapturedAt: new Date().toISOString(),
      planActivatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    await page.route("**/api/v1/payments/orders", async (route) => {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            payment: { ...mockPaymentRecord, status: "PENDING", razorpayPaymentId: null },
            razorpayOrderId: "order_e2e_mock_1",
            razorpayKeyId: "rzp_test_e2e_mock",
            amountInPaise: 29900,
            currency: "INR"
          },
          meta: { requestId: "e2e-order" }
        })
      });
    });

    await page.route("**/api/v1/payments/verify", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            payment: mockPaymentRecord,
            fulfilled: true
          },
          meta: { requestId: "e2e-verify" }
        })
      });
    });

    await page.route("**/api/v1/payments/history*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: { payments: [mockPaymentRecord] },
          meta: {
            requestId: "e2e-hist",
            pagination: { page: 1, limit: 10, total: 1, totalPages: 1 }
          }
        })
      });
    });

    // 5. Open /pricing and test Checkout success
    await page.goto("/pricing");
    await expect(page.getByRole("button", { name: "Purchase Pro" })).toBeEnabled();
    await page.getByRole("button", { name: "Purchase Pro" }).click();
    await expect(page.getByRole("status")).toContainText(/activated|verified|success/i);

    // 6. Test Checkout failure state
    await page.evaluate(() => {
      (window as unknown as { __rzpMode?: string }).__rzpMode = "fail";
    });
    await page.getByRole("button", { name: "Purchase Pro" }).click();
    await expect(page.getByRole("alert")).toContainText(/Simulated card decline|failed/i);

    // 7. Test Checkout dismissal/cancellation state
    await page.evaluate(() => {
      (window as unknown as { __rzpMode?: string }).__rzpMode = "dismiss";
    });
    await page.getByRole("button", { name: "Purchase Pro" }).click();
    await expect(page.getByRole("status")).toContainText(/cancelled|closed/i);

    // 8. Navigate to /billing and verify Payment History renders CAPTURED order
    await page.getByRole("link", { name: "Billing" }).click();
    await expect(page).toHaveURL(/\/billing$/);
    await expect(page.getByRole("heading", { name: "Payment History" })).toBeVisible();
    await expect(page.getByText("order_e2e_mock_1")).toBeVisible();
    await expect(page.getByText("CAPTURED", { exact: true })).toBeVisible();

    await request.delete("http://127.0.0.1:8025/api/v1/messages");
  });
});
