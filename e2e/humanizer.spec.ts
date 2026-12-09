import { expect, test } from "@playwright/test";
import { Worker } from "bullmq";
import { AIProviderError, type AIProvider } from "@xzy/ai";
import { CreditsService, connectDatabase, disconnectDatabase } from "@xzy/database";
import { QUEUE_NAMES, createRedisConnection, type HumanizationJobPayload } from "@xzy/queues";
import { createHumanizerJobProcessor } from "../apps/worker/src/processors/humanizer.processor";

let worker: Worker<HumanizationJobPayload> | null = null;
let redis: ReturnType<typeof createRedisConnection> | null = null;

test.describe("Phase 4 End-to-End Humanizer Flow", () => {
  test.beforeAll(async () => {
    const mongoUri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai?replicaSet=rs0";
    const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6380";

    await connectDatabase(mongoUri);
    redis = createRedisConnection(redisUrl);
    await redis.ping();

    const deterministicTestProvider: AIProvider = {
      getProviderName: () => "gemini",
      getModelName: () => "gemini-2.5-flash",
      humanize: async (input) => {
        if (input.includes("SIMULATE_PROVIDER_FAILURE")) {
          throw new AIProviderError("AI_QUOTA_EXCEEDED", "Simulated E2E failure", false);
        }
        return {
          text: `Humanized: ${input}`,
          provider: "gemini",
          model: "gemini-2.5-flash",
          inputTokens: 15,
          outputTokens: 12,
          durationMs: 45
        };
      }
    };

    const creditsService = new CreditsService({ creditRolloverEnabled: false });
    worker = new Worker<HumanizationJobPayload>(
      QUEUE_NAMES.humanizerJobs,
      createHumanizerJobProcessor({
        aiProvider: deterministicTestProvider,
        creditsService,
        maxRetries: 0,
        timeoutMs: 10_000
      }),
      { connection: redis, concurrency: 2 }
    );
  });

  test.afterAll(async () => {
    if (worker) await worker.close();
    if (redis) await redis.quit();
    await disconnectDatabase();
  });

  test("register, verify email, humanize text, view history, and verify automatic refund on provider failure", async ({
    page,
    request
  }) => {
    const uniqueEmail = `phase4.e2e.${Date.now()}@example.com`;
    const password = "E2EPhase4Password123!";

    await request.delete("http://127.0.0.1:8025/api/v1/messages");

    // 1. Register
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Phase4 Writer");
    await page.getByLabel("Email").fill(uniqueEmail);
    await page.getByLabel("Password (min 10 characters)").fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("status")).toContainText(uniqueEmail);

    // 2. Verify email via Mailpit
    let verifyUrl: string | null = null;
    for (let i = 0; i < 15; i++) {
      const listRes = await request.get("http://127.0.0.1:8025/api/v1/messages");
      const listJson = (await listRes.json()) as {
        messages?: Array<{ ID: string; To: Array<{ Address: string }> }>;
      };
      const msg = listJson.messages?.find((m) =>
        m.To.some((r) => r.Address.toLowerCase() === uniqueEmail)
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
    await page.goto(verifyUrl!);
    await expect(page.getByRole("status")).toContainText("Your email has been verified");

    // 3. Login & navigate to /humanizer
    await page.goto("/login");
    await page.getByLabel("Email").fill(uniqueEmail);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/security$/);

    await page.getByRole("link", { name: "Humanizer" }).click();
    await expect(page).toHaveURL(/\/humanizer$/);
    await expect(page.getByRole("link", { name: "Credits (100)" })).toBeVisible();

    // 4. Enter text in TipTap editor & submit
    const editor = page.getByLabel("Original text editor");
    await editor.click();
    await editor.fill("This sentence was drafted by an AI assistant.");
    await page.getByRole("button", { name: "Humanize Text" }).click();

    // 5. Wait for polling to complete and output to appear
    await expect(page.getByLabel("Humanized output text")).toHaveValue(
      "Humanized: This sentence was drafted by an AI assistant.",
      { timeout: 15_000 }
    );
    await expect(page.getByRole("link", { name: "Credits (99)" })).toBeVisible();

    // 6. Verify History page shows completed job
    await page.getByRole("link", { name: "History", exact: true }).click();
    await expect(page).toHaveURL(/\/humanizer\/history$/);
    await expect(page.getByText("COMPLETED").first()).toBeVisible();

    // 7. Return to Humanizer and simulate provider failure -> verify automatic refund (stays 99)
    await page.getByRole("link", { name: "Humanizer", exact: true }).click();
    await page.getByRole("button", { name: "Clear Result" }).click();
    await page.getByLabel("Original text editor").click();
    await page.getByLabel("Original text editor").fill("SIMULATE_PROVIDER_FAILURE test input");
    await page.getByRole("button", { name: "Humanize Text" }).click();

    await expect(page.getByText(/Processing failed/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("link", { name: "Credits (99)" })).toBeVisible();
  });
});
