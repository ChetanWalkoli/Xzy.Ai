import type { ApiErrorResponse, ApiSuccessResponse } from "@xzy/shared-types";

const API_ORIGIN =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/api\/v1\/?$/, "") ?? "http://localhost:4000";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Array<{ field?: string; message: string }>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Array<{ field?: string; message: string }>
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function getCookie(name: string): string | null {
  const prefix = `${name}=`;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

export async function apiFetchEnvelope<T>(
  path: string,
  init: RequestInit = {}
): Promise<ApiSuccessResponse<T>> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);

  if (!headers.has("Content-Type") && init.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }

  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const csrfToken = getCookie("xzy_csrf");
    if (csrfToken) {
      headers.set("X-CSRF-Token", csrfToken);
    }
  }

  const response = await fetch(`${API_ORIGIN}${path}`, {
    ...init,
    method,
    headers,
    credentials: "include"
  });

  const json = (await response.json()) as ApiSuccessResponse<T> | ApiErrorResponse;

  if (!response.ok || !json.success) {
    const err = json as ApiErrorResponse;
    throw new ApiClientError(
      response.status,
      err.error?.code ?? "REQUEST_FAILED",
      err.error?.message ?? "Request failed",
      err.error?.details
    );
  }

  return json;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const json = await apiFetchEnvelope<T>(path, init);
  return json.data;
}

export async function apiDownloadBlob(
  path: string,
  fallbackFilename: string
): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch(`${API_ORIGIN}${path}`, {
    method: "GET",
    credentials: "include"
  });

  if (!response.ok) {
    let errBody: ApiErrorResponse | null = null;
    try {
      errBody = (await response.json()) as ApiErrorResponse;
    } catch {
      errBody = null;
    }
    throw new ApiClientError(
      response.status,
      errBody?.error?.code ?? "REQUEST_FAILED",
      errBody?.error?.message ?? "Request failed",
      errBody?.error?.details
    );
  }

  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="([^"]+)"/i.exec(disposition);
  const filename = match?.[1] ?? fallbackFilename;
  const blob = await response.blob();
  return { blob, filename };
}
