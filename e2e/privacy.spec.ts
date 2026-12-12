import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test.describe("Phase 9 Stage D: User Privacy UI E2E", () => {
  test("exports personal data JSON, validates deletion modal, revokes sessions on deletion, and redirects to login", async ({
    page,
    request
  }) => {
    const uniqueEmail = `phase9.privacy.${Date.now()}@example.com`;
    const password = "E2EPhase9Password123!";

    await request.delete("http://127.0.0.1:8025/api/v1/messages");

    // 1. Register & sign in
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Phase9 Privacy");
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

    // 2. Navigate to /privacy via sidebar
    await page.getByRole("link", { name: "Privacy", exact: true }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByRole("heading", { name: "Privacy & Data Controls" })).toBeVisible();
    await expect(page.getByText("No account deletion request on file.")).toBeVisible();

    // 3. Download personal data export & verify JSON attachment
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download My Data" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^xzy-data-export-\d{4}-\d{2}-\d{2}\.json$/);
    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    const rawJson = await readFile(filePath!, "utf8");
    expect(rawJson).toContain(uniqueEmail);
    expect(rawJson).not.toContain("passwordHash");
    await expect(page.getByText(/Export ready: downloaded xzy-data-export-/)).toBeVisible();

    // 4. Open deletion dialog, test wrong password, then confirm deletion
    await page.getByRole("button", { name: "Request Account Deletion" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();

    await page.getByLabel("Current password").fill("WrongPassword123!");
    await page.getByLabel(/Type DELETE to confirm/i).fill("DELETE");
    await page.getByRole("button", { name: "Confirm Permanent Deletion" }).click();
    await expect(page.getByText("Incorrect current password. Please try again.")).toBeVisible();

    await page.getByLabel("Current password").fill(password);
    await page.getByRole("button", { name: "Confirm Permanent Deletion" }).click();

    // 5. Redirected to /login & session immediately revoked
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByText(/all active sessions have been signed out/i)).toBeVisible();

    await page.goto("/privacy");
    await expect(page).toHaveURL(/\/login$/);
  });
});
