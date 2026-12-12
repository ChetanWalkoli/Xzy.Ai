// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PrivacyPage } from "../features/privacy/PrivacyPage";
import { useAuthUiStore } from "../stores/auth.store";

function renderPrivacy(initialPath = "/privacy") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/login" element={<div>Login Screen</div>} />
          <Route path="/support" element={<div>Support Screen</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function mockCommonLayoutEndpoints(url: string): Response | null {
  if (url.endsWith("/credits/summary")) {
    return new Response(
      JSON.stringify({
        success: true,
        data: { wallet: { availableCredits: 100 } },
        meta: { requestId: "r-sum" }
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }
  if (url.includes("/notifications")) {
    return new Response(
      JSON.stringify({
        success: true,
        data: { notifications: [], unreadCount: 0 },
        meta: { requestId: "r-notif" }
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }
  return null;
}

describe("Phase 9 Stage D: PrivacyPage component tests", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useAuthUiStore.setState({ sessionNotice: null });
  });

  it("renders PrivacyPage empty state, handles successful export download, and handles 429 rate limits", async () => {
    let exportCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const common = mockCommonLayoutEndpoints(url);
      if (common) return common;

      if (url.endsWith("/privacy/deletion-request")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: { deletionRequest: null },
            meta: { requestId: "r-del" }
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.endsWith("/privacy/export")) {
        exportCalls += 1;
        if (exportCalls === 1) {
          return new Response(JSON.stringify({ profile: { email: "u@example.com" } }), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Content-Disposition": 'attachment; filename="xzy-data-export-2026-12-12.json"'
            }
          });
        }
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: "RATE_LIMITED", message: "Too many requests." },
            meta: { requestId: "r-rl" }
          }),
          { status: 429, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
    });

    const createObjectURL = vi.fn(() => "blob:mock-export");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, configurable: true });

    renderPrivacy();

    expect(await screen.findByText("No account deletion request on file.")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Help & Support" }).length).toBeGreaterThanOrEqual(
      2
    );

    // 1. Successful export
    fireEvent.click(screen.getByRole("button", { name: "Download My Data" }));
    expect(
      await screen.findByText("Export ready: downloaded xzy-data-export-2026-12-12.json.")
    ).toBeInTheDocument();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-export");

    // 2. Rate-limited export -> clear alert
    fireEvent.click(screen.getByRole("button", { name: "Download My Data" }));
    expect(await screen.findByText(/hourly data export limit/i)).toBeInTheDocument();
  });

  it("renders existing deletion request status and disables new request when active", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const common = mockCommonLayoutEndpoints(url);
      if (common) return common;

      if (url.endsWith("/privacy/deletion-request")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              deletionRequest: {
                id: "del-1",
                userId: "u1",
                status: "processing",
                reason: "Moving away",
                scheduledFor: "2026-12-12T10:00:00.000Z",
                completedAt: null,
                summary: null,
                createdAt: "2026-12-12T10:00:00.000Z",
                updatedAt: "2026-12-12T10:01:00.000Z"
              }
            },
            meta: { requestId: "r-del" }
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
    });

    renderPrivacy();

    expect(await screen.findByText("Processing")).toBeInTheDocument();
    expect(screen.getByText("Moving away")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deletion Request Already Active" })).toBeDisabled();
  });

  it("validates confirmation dialog, surfaces wrong password error, and redirects to /login on successful deletion", async () => {
    let deleteAttempt = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const common = mockCommonLayoutEndpoints(url);
      if (common) return common;

      if (url.endsWith("/privacy/deletion-request") && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: { deletionRequest: null },
            meta: { requestId: "r-del" }
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.endsWith("/privacy/deletion-request") && init?.method === "POST") {
        deleteAttempt += 1;
        if (deleteAttempt === 1) {
          return new Response(
            JSON.stringify({
              success: false,
              error: { code: "INVALID_CREDENTIALS", message: "Invalid password." },
              meta: { requestId: "r-badpw" }
            }),
            { status: 401, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              deletionRequest: {
                id: "del-2",
                userId: "u1",
                status: "requested",
                reason: null,
                scheduledFor: "2026-12-12T12:00:00.000Z",
                completedAt: null,
                summary: null,
                createdAt: "2026-12-12T12:00:00.000Z",
                updatedAt: "2026-12-12T12:00:00.000Z"
              }
            },
            meta: { requestId: "r-ok" }
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
    });

    renderPrivacy();

    fireEvent.click(await screen.findByRole("button", { name: "Request Account Deletion" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", { name: "Confirm Permanent Deletion" });
    expect(confirmBtn).toBeDisabled();

    // Exact "DELETE" required
    fireEvent.change(screen.getByLabelText("Current password"), {
      target: { value: "WrongPass123!" }
    });
    fireEvent.change(screen.getByLabelText(/Type DELETE to confirm/i), {
      target: { value: "delete" }
    });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Type DELETE to confirm/i), {
      target: { value: "DELETE" }
    });
    expect(confirmBtn).toBeEnabled();

    // Incorrect password -> inline error, stays in modal
    fireEvent.click(confirmBtn);
    expect(
      await screen.findByText("Incorrect current password. Please try again.")
    ).toBeInTheDocument();

    // Correct password -> redirects to /login with logged-out notice
    fireEvent.change(screen.getByLabelText("Current password"), {
      target: { value: "CorrectPass123!" }
    });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByText("Login Screen")).toBeInTheDocument();
    });
    expect(useAuthUiStore.getState().sessionNotice).toMatch(/all active sessions have been signed out/i);
  });
});
