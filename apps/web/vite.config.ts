import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ command }) => {
  const enforceStrictProdApiUrl =
    command === "build" &&
    (process.env.CF_PAGES === "1" || process.env.STRICT_PROD_WEB_BUILD === "true");

  if (enforceStrictProdApiUrl) {
    const rawApiUrl = (process.env.VITE_API_BASE_URL ?? "").trim();
    if (!rawApiUrl) {
      throw new Error(
        "VITE_API_BASE_URL is required for production static builds (e.g. https://api.xzy.ai/api/v1)."
      );
    }
    const parsed = new URL(rawApiUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol !== "https:" ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1"
    ) {
      throw new Error(
        `VITE_API_BASE_URL must use https:// with a non-localhost host in production builds (received "${rawApiUrl}").`
      );
    }
  }

  return {
    plugins: [react()],
    server: {
      port: 5173
    }
  };
});
