import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 45_000,
  use: {
    baseURL: "http://localhost:5173",
    headless: true
  },
  webServer: [
    {
      command: "pnpm --filter @xzy/api dev",
      url: "http://localhost:4000/api/v1/health",
      reuseExistingServer: true,
      timeout: 30_000
    },
    {
      command: "pnpm --filter @xzy/worker dev",
      reuseExistingServer: true,
      timeout: 30_000
    },
    {
      command: "pnpm --filter @xzy/web dev",
      url: "http://localhost:5173",
      reuseExistingServer: true,
      timeout: 30_000
    }
  ]
});
