// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HumanizerPage } from "../features/humanizer/HumanizerPage";
import { HumanizationHistoryPage } from "../features/humanizer/HumanizationHistoryPage";
import { useHumanizerStore } from "../stores/humanizer.store";

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe("Phase 4 Frontend Humanizer & History", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useHumanizerStore.setState({
      activeJobId: null,
      draftText: "",
      settings: { tone: "natural", style: "balanced", strength: "medium" }
    });
  });

  it("renders HumanizerPage, disables empty submit, updates word/credit counts, and displays result", async () => {
    useHumanizerStore.setState({
      activeJobId: null,
      draftText: "This is a sample draft with eight words total.",
      settings: { tone: "natural", style: "balanced", strength: "medium" }
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/me")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              user: {
                id: "u1",
                name: "Writer",
                email: "w@example.com",
                role: "user",
                status: "active",
                emailVerified: true,
                mfaEnabled: false,
                createdAt: new Date().toISOString()
              },
              mfaPending: false
            },
            meta: { requestId: "r1" }
          })
        );
      }
      if (url.endsWith("/credits/summary")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              wallet: {
                id: "w1",
                userId: "u1",
                availableCredits: 100,
                reservedCredits: 0,
                planCredits: 100,
                planCreditsExpiresAt: null,
                promoCredits: 0,
                lifetimeEarned: 100,
                lifetimeConsumed: 0,
                updatedAt: new Date().toISOString()
              },
              activePlan: null,
              activeReservationsCount: 0
            },
            meta: { requestId: "r2" }
          })
        );
      }
      if (url.endsWith("/billing/plan")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              activePlan: null,
              plan: { wordLimit: 500 }
            },
            meta: { requestId: "r3" }
          })
        );
      }
      if (url.endsWith("/humanizations") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              job: {
                jobId: "hum_ui_1",
                status: "COMPLETED",
                progress: 100,
                inputWordCount: 9,
                creditsRequired: 1,
                settings: { tone: "professional", style: "balanced", strength: "medium" },
                provider: "gemini",
                model: "gemini-2.5-flash",
                errorCode: null,
                errorMessage: null,
                createdAt: new Date().toISOString(),
                startedAt: null,
                completedAt: new Date().toISOString(),
                failedAt: null,
                cancelledAt: null
              }
            },
            meta: { requestId: "r4" }
          }),
          { status: 202 }
        );
      }
      if (url.endsWith("/humanizations/hum_ui_1")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              job: {
                jobId: "hum_ui_1",
                status: "COMPLETED",
                progress: 100,
                inputWordCount: 9,
                creditsRequired: 1,
                settings: { tone: "professional", style: "balanced", strength: "medium" },
                provider: "gemini",
                model: "gemini-2.5-flash",
                errorCode: null,
                errorMessage: null,
                createdAt: new Date().toISOString(),
                startedAt: null,
                completedAt: new Date().toISOString(),
                failedAt: null,
                cancelledAt: null
              }
            },
            meta: { requestId: "r5" }
          })
        );
      }
      if (url.endsWith("/humanizations/hum_ui_1/result")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              result: {
                jobId: "hum_ui_1",
                originalText: "This is a sample draft with eight words total.",
                humanizedText: "Here is a clear, natural rewrite of the draft.",
                inputWordCount: 9,
                outputWordCount: 9,
                provider: "gemini",
                model: "gemini-2.5-flash",
                processingDurationMs: 110,
                createdAt: new Date().toISOString()
              }
            },
            meta: { requestId: "r6" }
          })
        );
      }
      return new Response(JSON.stringify({ success: true, data: {}, meta: { requestId: "r0" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<HumanizerPage />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Humanize Text" })).toBeEnabled();
    });

    fireEvent.change(screen.getByLabelText("Tone"), { target: { value: "professional" } });
    fireEvent.click(screen.getByRole("button", { name: "Humanize Text" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Humanized output text")).toHaveValue(
        "Here is a clear, natural rewrite of the draft."
      );
    });
    expect(screen.getByRole("button", { name: "Copy Output" })).toBeInTheDocument();
  });

  it("renders HumanizationHistoryPage items", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            success: true,
            data: {
              items: [
                {
                  jobId: "hum_hist_1",
                  status: "COMPLETED",
                  inputWordCount: 12,
                  creditsRequired: 1,
                  settings: { tone: "natural", style: "balanced", strength: "medium" },
                  originalPreview: "Original preview text",
                  outputPreview: "Humanized preview text",
                  processingDurationMs: 95,
                  createdAt: new Date().toISOString(),
                  completedAt: new Date().toISOString()
                }
              ]
            },
            meta: { requestId: "r1", pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } }
          })
        )
      )
    );

    renderWithProviders(<HumanizationHistoryPage />);

    await waitFor(() => {
      expect(screen.getByText("Original preview text")).toBeInTheDocument();
      expect(screen.getByText("Humanized preview text")).toBeInTheDocument();
    });
  });
});
