export type WritingTone =
  | "professional"
  | "conversational"
  | "academic"
  | "casual"
  | "custom";

export type WritingLevel = "simple" | "intermediate" | "advanced" | "default";

export type RewriteIntensity = "quality" | "balanced" | "strong";

export interface AIRequest {
  text: string;
  tone: WritingTone;
  writingLevel: WritingLevel;
  rewriteIntensity: RewriteIntensity;
  customInstructions?: string;
  systemPrompt: string;
  userPromptTemplate: string;
  modelConfig: {
    model: string;
    temperature: number;
    maxOutputTokens: number;
    timeoutMs: number;
  };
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
  readonly name: string;
  generateText(request: AIRequest): Promise<AIResponse>;
}

export type AIProviderErrorCode =
  | "PROVIDER_RATE_LIMIT"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_CONTENT_BLOCKED"
  | "PROVIDER_UNAVAILABLE";

export class AIProviderError extends Error {
  readonly code: AIProviderErrorCode;
  readonly retryable: boolean;

  constructor(code: AIProviderErrorCode, message: string, retryable = true) {
    super(message);
    this.name = "AIProviderError";
    this.code = code;
    this.retryable = retryable;
  }
}
