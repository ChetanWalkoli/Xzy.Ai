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

test.describe("Phase 8 Notifications & Customer Support E2E", () => {
  test("delivers welcome notification, updates preferences, and completes user-admin ticket workflow without exposing internal notes", async ({
    page,
    request
  }) => {
    const ts = Date.now();
    const userEmail = `phase8.user.${ts}@example.com`;
    const adminEmail = `phase8.admin.${ts}@example.com`;
    const password = "E2EPhase8Password123!";

    await request.delete("http://127.0.0.1:8025/api/v1/messages");

    // 1. Register & sign in as user
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Phase8 User");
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

    // 2. Toggle notification preferences in Security page
    await page.getByLabel("Billing & plan expiry emails").uncheck();
    await expect(page.getByText("Preferences saved.")).toBeVisible();

    // 3. Check welcome notification in /notifications & mark all as read
    await page.getByRole("link", { name: /Notifications/ }).click();
    await expect(page).toHaveURL(/\/notifications$/);
    await expect(page.getByText("Welcome to xzy.ai")).toBeVisible();
    await page.getByRole("button", { name: "Mark all as read" }).click();
    await expect(page.getByText("0 unread notifications.")).toBeVisible();

    // 4. Create support ticket in /support
    await page.getByRole("link", { name: "Help & Support" }).click();
    await expect(page).toHaveURL(/\/support$/);
    const ticketSubject = `Phase 8 E2E Help Request ${ts}`;
    await page.getByLabel("Subject").fill(ticketSubject);
    await page.getByLabel("Message").fill("Please verify my billing question.");
    await page.getByRole("button", { name: "Submit Ticket" }).click();
    await expect(page.getByText(/Ticket TKT-.* created\./)).toBeVisible();

    // Sign out user
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);

    // 5. Register & promote admin, enroll MFA, reply & add internal note in /admin/support
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Phase8 Admin");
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

    const enrollResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/auth/mfa/enroll") && res.status() === 200
    );
    await page.getByRole("button", { name: "Begin MFA enrollment" }).click();
    const enrollRes = await enrollResponsePromise;
    const enrollJson = (await enrollRes.json()) as { data: { otpauthUri: string } };
    const totp = OTPAuth.URI.parse(enrollJson.data.otpauthUri);
    await page.getByLabel("6-digit authenticator code").fill(totp.generate());
    await page.getByRole("button", { name: "Verify & enable MFA" }).click();
    await expect(page.getByText(/Recovery codes/i)).toBeVisible();

    await page.goto("/admin/support");
    await page.getByLabel("Search support tickets").fill(ticketSubject);
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(page.getByText(ticketSubject)).toBeVisible();
    await page.getByRole("link", { name: "Open" }).first().click();

    // Save internal note
    await page.getByLabel(/Internal note only/i).check();
    await page.getByLabel("Admin message body").fill("SECRET_INTERNAL_ADMIN_NOTE");
    await page.getByRole("button", { name: "Save Internal Note" }).click();
    await expect(page.getByText("Internal note saved.")).toBeVisible();

    // Send public reply
    await page.getByLabel(/Internal note only/i).uncheck();
    await page.getByLabel("Admin message body").fill("Public answer from support.");
    await page.getByRole("button", { name: "Send Public Reply" }).click();
    await expect(page.getByText("Public reply sent to user.")).toBeVisible();

    // Sign out admin & sign back in as user -> verify public reply visible, internal note hidden
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByLabel("Email").fill(userEmail);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/security$/);

    await page.getByRole("link", { name: "Help & Support" }).click();
    await expect(page).toHaveURL(/\/support$/);
    await page.getByRole("link", { name: "View", exact: true }).first().click();
    await expect(page.getByText("Public answer from support.")).toBeVisible();
    await expect(page.getByText("SECRET_INTERNAL_ADMIN_NOTE")).toHaveCount(0);
  });
});
