import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import * as Sentry from "@sentry/react";
import "./styles/globals.scss";
import { App } from "./app/App";
import { initWebSentry } from "./lib/sentry";

initWebSentry();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Sentry.ErrorBoundary
      fallback={
        <main style={{ padding: "32px", fontFamily: "system-ui, sans-serif" }}>
          <h1>Something went wrong</h1>
          <p>An unexpected error occurred. Please refresh the page and try again.</p>
        </main>
      }
    >
      <App />
    </Sentry.ErrorBoundary>
  </StrictMode>
);
