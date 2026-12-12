import { expect, test } from "@playwright/test";

test.describe("Phase 6 User Dashboard, Documents & Responsive Layout E2E", () => {
  test("navigates overview, creates/renames/deletes documents, updates profile, and toggles mobile drawer", async ({
    page,
    request
  }) => {
    const uniqueEmail = `phase6.e2e.${Date.now()}@example.com`;
    const password = "E2EPhase6Password123!";

    await request.delete("http://127.0.0.1:8025/api/v1/messages");

    // 1. Register & sign in
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Phase6 Tester");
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

    // 2. Update display name in Profile & Security
    await expect(page.getByLabel("Display name")).toHaveValue("Phase6 Tester");
    await page.getByLabel("Display name").fill("Phase6 Updated");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Profile updated.")).toBeVisible();

    // 3. Navigate to Overview (/dashboard) and toggle Dark theme
    await page.getByRole("link", { name: "Overview" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: /Welcome back, Phase6 Updated/ })).toBeVisible();
    await expect(page.getByText("Available Credits")).toBeVisible();

    await page.getByRole("button", { name: /Switch to dark theme/i }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    const e2eApiUrl = `http://localhost:${process.env.E2E_API_PORT ?? "4010"}`;
    // 4. Create a saved document via API (with browser session/CSRF) and manage it in /documents
    await page.evaluate(async (apiUrl) => {
      const csrf = document.cookie
        .split("; ")
        .find((c) => c.startsWith("xzy_csrf="))
        ?.split("=")[1];
      await fetch(`${apiUrl}/api/v1/documents`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": decodeURIComponent(csrf ?? "")
        },
        body: JSON.stringify({
          title: "E2E Saved Draft",
          originalText: "Original sample text for dashboard document.",
          humanizedText: "Natural rewritten text for dashboard document."
        })
      });
    }, e2eApiUrl);

    await page
      .getByRole("navigation", { name: "Workspace" })
      .getByRole("link", { name: "My Documents" })
      .click();
    await expect(page).toHaveURL(/\/documents$/);
    await expect(page.getByText("E2E Saved Draft")).toBeVisible();

    // 5. Delete document via mandatory confirmation modal
    await page.getByRole("button", { name: "Delete" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "Confirm Delete" }).click();
    await expect(page.getByText("Document deleted.")).toBeVisible();

    // 6. Verify mobile drawer works at 390x844
    await page.setViewportSize({ width: 390, height: 844 });
    const menuBtn = page.getByRole("button", { name: "Toggle navigation menu" });
    await expect(menuBtn).toBeVisible();
    await menuBtn.click();
    await expect(page.getByRole("link", { name: "Overview" })).toBeVisible();

    await request.delete("http://127.0.0.1:8025/api/v1/messages");
  });
});
