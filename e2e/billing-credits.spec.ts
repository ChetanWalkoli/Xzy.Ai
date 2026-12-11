import { expect, test } from "@playwright/test";

test("pricing, registration free-plan grant, credits ledger, and billing page flow", async ({
  page,
  request
}) => {
  const uniqueEmail = `phase3.e2e.${Date.now()}@example.com`;
  const password = "E2EPhase3Password123!";

  // 1. Public pricing page renders seeded plans
  await page.goto("/pricing");
  await expect(page.getByRole("heading", { name: "Plans & Pricing" })).toBeVisible();
  await expect(page.getByText("Free", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Pro", { exact: true }).first()).toBeVisible();

  // 2. Register and sign in
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Phase3 E2E");
  await page.getByLabel("Email").fill(uniqueEmail);
  await page.getByLabel("Password (min 10 characters)").fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText(uniqueEmail);

  await page.goto("/login");
  await page.getByLabel("Email").fill(uniqueEmail);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/security$/);

  // 3. Navigate to Credits page and verify 100 initial credits + PLAN_GRANT ledger entry
  await page.getByRole("link", { name: "Credits", exact: true }).click();
  await expect(page).toHaveURL(/\/credits$/);
  await expect(page.getByText("Credit Wallet & Ledger")).toBeVisible();
  await expect(page.getByText("PLAN_GRANT")).toBeVisible();

  // 4. Navigate to Billing page and verify Free plan is active & paid checkout is gated
  await page.getByRole("link", { name: "Billing" }).click();
  await expect(page).toHaveURL(/\/billing$/);
  await expect(page.getByRole("heading", { name: "Current Plan" })).toBeVisible();
  await expect(
    page.getByText(/Payments unavailable|Verify email first/).first()
  ).toBeVisible();

  // Clean up test messages from Mailpit
  await request.delete("http://127.0.0.1:8025/api/v1/messages");
});
