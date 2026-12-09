import type { HumanizationSettings } from "@xzy/shared-types";

export interface HumanizeOptions {
  settings: HumanizationSettings;
  timeoutMs?: number;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface AIResponse {
  text: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
}

export interface AIProvider {
  humanize(input: string, options: HumanizeOptions): Promise<AIResponse>;
  getProviderName(): string;
  getModelName(): string;
}

export type AIProviderErrorCode =
  | "AI_RATE_LIMITED"
  | "AI_QUOTA_EXCEEDED"
  | "AI_TIMEOUT"
  | "AI_UNAVAILABLE"
  | "AI_INVALID_RESPONSE"
  | "AI_CONFIGURATION_ERROR"
  | "AI_CONTENT_BLOCKED";

export class AIProviderError extends Error {
  readonly code: AIProviderErrorCode;
  readonly retryable: boolean;

  constructor(code: AIProviderErrorCode, message: string, retryable: boolean) {
    super(message);
    this.name = "AIProviderError";
    this.code = code;
    this.retryable = retryable;
  }
}
