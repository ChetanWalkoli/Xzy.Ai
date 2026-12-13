import { expect, test } from "@playwright/test";
import * as OTPAuth from "otpauth";
import {
  UserModel,
  assertSafeMongoUriForEnvironment,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";

const DEV_MONGO_URI =
  process.env.E2E_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai?replicaSet=rs0";
assertSafeMongoUriForEnvironment(DEV_MONGO_URI, "test");

test.describe("Phase 7 Admin Dashboard, RBAC, MFA & Audit Logs E2E", () => {
  test("blocks ordinary users, enforces admin TOTP MFA, manages users/credits/plans, and records audit logs", async ({
    page,
    request
  }) => {
    const ts = Date.now();
    const userEmail = `phase7.user.${ts}@example.com`;
    const adminEmail = `phase7.admin.${ts}@example.com`;
    const password = "E2EPhase7Password123!";

    await request.delete("http://127.0.0.1:8025/api/v1/messages");

    // 1. Register & log in as ordinary user -> blocked from /admin
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Phase7 Ordinary");
    await page.getByLabel("Email").fill(userEmail);
    await page.getByLabel("Password (min 10 characters)").fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("status")).toContainText(userEmail);

    await page.goto("/login");
    await page.getByLabel("Email").fill(userEmail);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/security$/);

    await page.goto("/admin");
    await expect(page).toHaveURL(/\/dashboard$/);

    // Sign out ordinary user
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);

    // 2. Register admin candidate, promote to admin in DB, sign in -> redirected to /admin/mfa
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Phase7 Admin");
    await page.getByLabel("Email").fill(adminEmail);
    await page.getByLabel("Password (min 10 characters)").fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("status")).toContainText(adminEmail);

    await connectDatabase(DEV_MONGO_URI);
    await UserModel.updateOne(
      { emailNormalized: adminEmail.toLowerCase() },
      { $set: { role: "admin", emailVerifiedAt: new Date() } }
    );
    await disconnectDatabase();

    await page.goto("/login");
    await page.getByLabel("Email").fill(adminEmail);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/admin\/mfa$/);

    // 3. Enroll TOTP MFA and verify
    const enrollResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/auth/mfa/enroll") && res.status() === 200
    );
    await page.getByRole("button", { name: "Begin MFA enrollment" }).click();
    const enrollRes = await enrollResponsePromise;
    const enrollJson = (await enrollRes.json()) as {
      data: { otpauthUri: string };
    };
    const totp = OTPAuth.URI.parse(enrollJson.data.otpauthUri);
    await page.getByLabel("6-digit authenticator code").fill(totp.generate());
    await page.getByRole("button", { name: "Verify & enable MFA" }).click();
    await expect(page.getByText(/Recovery codes/i)).toBeVisible();

    // 4. Open Admin Overview & Analytics (/admin)
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Platform Overview" })).toBeVisible();
    await expect(page.getByText("Monetary AI Cost", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Time-Series Analytics/i })).toBeVisible();

    // 5. Manage users: search, adjust credits, suspend & reactivate
    await page.getByRole("link", { name: "Users & Credits" }).click();
    await expect(page).toHaveURL(/\/admin\/users$/);
    await page.getByLabel("Search users").fill(userEmail);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByText(userEmail)).toBeVisible();

    await page.getByRole("button", { name: "Adjust Credits" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByLabel(/Audit reason/i).fill("E2E goodwill grant");
    await page.getByRole("button", { name: "Confirm Adjustment" }).click();
    await expect(page.getByText("Credit adjustment recorded and audited.")).toBeVisible();

    await page.getByRole("button", { name: "Suspend" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByLabel(/Audit reason/i).fill("E2E suspension test");
    await page.getByRole("button", { name: "Confirm Suspend" }).click();
    await expect(page.getByText(/is now suspended\./)).toBeVisible();

    await page.getByRole("button", { name: "Reactivate" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByLabel(/Audit reason/i).fill("E2E reactivation test");
    await page.getByRole("button", { name: "Confirm Reactivate" }).click();
    await expect(page.getByText(/is now active\./)).toBeVisible();

    // 6. Verify Plans, Payments, AI Jobs, and Audit Logs pages render cleanly
    await page.getByRole("link", { name: "Plans" }).click();
    await expect(page).toHaveURL(/\/admin\/plans$/);
    await expect(page.getByRole("heading", { name: "Plans Administration" })).toBeVisible();

    await page.getByRole("link", { name: "Payments & Webhooks" }).click();
    await expect(page).toHaveURL(/\/admin\/payments$/);
    await expect(page.getByRole("heading", { name: /Payments & Webhooks/i })).toBeVisible();

    await page.getByRole("link", { name: "AI Jobs" }).click();
    await expect(page).toHaveURL(/\/admin\/jobs$/);
    await expect(page.getByRole("heading", { name: "AI Job Monitoring" })).toBeVisible();

    await page.getByRole("link", { name: "Audit Logs" }).click();
    await expect(page).toHaveURL(/\/admin\/audit-logs$/);
    await expect(page.getByText("user.suspended").first()).toBeVisible();
  });
});
