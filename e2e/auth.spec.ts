import { expect, test } from "@playwright/test";

test("complete user registration, Mailpit email verification, login, and logout workflow", async ({
  page,
  request
}) => {
  const uniqueEmail = `e2e.${Date.now()}@example.com`;
  const password = "E2ESecurePassword123!";

  // Clear Mailpit inbox before test
  await request.delete("http://127.0.0.1:8025/api/v1/messages");

  // 1. Register via UI
  await page.goto("/register");
  await page.getByLabel("Full name").fill("E2E Tester");
  await page.getByLabel("Email").fill(uniqueEmail);
  await page.getByLabel("Password (min 10 characters)").fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByRole("status")).toContainText(uniqueEmail);

  // 2. Poll Mailpit API for verification email delivered by BullMQ worker
  let verifyUrl: string | null = null;
  for (let i = 0; i < 15; i++) {
    const listRes = await request.get("http://127.0.0.1:8025/api/v1/messages");
    const listJson = (await listRes.json()) as {
      messages?: Array<{ ID: string; To: Array<{ Address: string }> }>;
    };
    const msg = listJson.messages?.find((m) =>
      m.To.some((recipient) => recipient.Address.toLowerCase() === uniqueEmail)
    );
    if (msg) {
      const detailRes = await request.get(`http://127.0.0.1:8025/api/v1/message/${msg.ID}`);
      const detail = (await detailRes.json()) as { Text: string };
      const match = detail.Text.match(/https?:\/\/localhost:5173\/verify-email\?token=[^\s]+/);
      if (match) {
        verifyUrl = match[0];
        break;
      }
    }
    await page.waitForTimeout(500);
  }

  expect(verifyUrl).toBeTruthy();

  // 3. Open verification URL in browser
  await page.goto(verifyUrl!);
  await expect(page.getByRole("status")).toContainText("Your email has been verified");

  // 4. Sign in via UI
  await page.goto("/login");
  await page.getByLabel("Email").fill(uniqueEmail);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(/\/security$/);
  await expect(page.getByText("Email address verified.")).toBeVisible();
  await expect(page.getByText("Active sessions")).toBeVisible();

  // 5. Sign out
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
});
