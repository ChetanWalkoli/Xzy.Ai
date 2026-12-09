import type { HumanizationSettings } from "@xzy/shared-types";

export interface HumanizeOptions {
  settings: HumanizationSettings;
  timeoutMs?: number;
  temperature?: number;
  maxOutputTokens?: number;
  correlationId?: string;
  enableQualityEval?: boolean;
}

export interface AIResponse {
  text: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  revisionAttempted?: boolean;
  qualityIssues?: string[];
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

export interface AIProviderErrorDetails {
  httpStatus?: number;
  providerErrorCode?: string;
}

export class AIProviderError extends Error {
  readonly code: AIProviderErrorCode;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly providerErrorCode?: string;

  constructor(
    code: AIProviderErrorCode,
    message: string,
    retryable: boolean,
    details?: AIProviderErrorDetails
  ) {
    super(message);
    this.name = "AIProviderError";
    this.code = code;
    this.retryable = retryable;
    this.httpStatus = details?.httpStatus;
    this.providerErrorCode = details?.providerErrorCode;
  }
}
