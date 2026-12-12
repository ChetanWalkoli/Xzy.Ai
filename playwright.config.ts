import { defineConfig } from "@playwright/test";

const e2eRunNamespace = `e2e:${process.env.PLAYWRIGHT_RUN_ID ?? Date.now()}`;
const e2eApiPort = process.env.E2E_API_PORT ?? "4010";
const e2eWebPort = process.env.E2E_WEB_PORT ?? "5174";
const e2eApiUrl = `http://localhost:${e2eApiPort}`;
const e2eWebUrl = `http://localhost:${e2eWebPort}`;

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 45_000,
  use: {
    baseURL: e2eWebUrl,
    headless: true
  },
  webServer: [
    {
      command: "pnpm --filter @xzy/api dev",
      port: Number(e2eApiPort),
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        NODE_ENV: "test",
        API_PORT: e2eApiPort,
        WEB_BASE_URL: e2eWebUrl,
        ALLOWED_ORIGINS: e2eWebUrl,
        E2E_TEST_MODE: "true",
        RATE_LIMIT_KEY_PREFIX: e2eRunNamespace
      }
    },
    {
      command: "pnpm --filter @xzy/worker dev",
      reuseExistingServer: true,
      timeout: 30_000
    },
    {
      command: `pnpm --filter @xzy/web exec vite --port ${e2eWebPort} --strictPort`,
      port: Number(e2eWebPort),
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        VITE_API_BASE_URL: `${e2eApiUrl}/api/v1`
      }
    }
  ]
});
