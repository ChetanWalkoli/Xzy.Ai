import { GoogleGenAI } from "@google/genai";
import { buildHumanizationPrompt } from "./prompt-builder.js";
import { validateHumanizedOutput } from "./output-validator.js";
import { AIProviderError, type AIProvider, type AIResponse, type HumanizeOptions } from "./types.js";

export interface GeminiClientLike {
  models: {
    generateContent(params: {
      model: string;
      contents: string;
      config?: {
        systemInstruction?: string;
        temperature?: number;
        maxOutputTokens?: number;
        abortSignal?: AbortSignal;
      };
    }): Promise<{
      text?: string;
      candidates?: Array<{ finishReason?: string }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
      };
    }>;
  };
}

export interface GeminiProviderConfig {
  apiKey: string;
  model: string;
  defaultTimeoutMs?: number;
  client?: GeminiClientLike;
}

export class GeminiProvider implements AIProvider {
  private readonly model: string;
  private readonly defaultTimeoutMs: number;
  private readonly client: GeminiClientLike;

  constructor(config: GeminiProviderConfig) {
    if (!config.apiKey || !config.apiKey.trim()) {
      throw new AIProviderError(
        "AI_CONFIGURATION_ERROR",
        "GEMINI_API_KEY is not configured.",
        false
      );
    }
    if (!config.model || !config.model.trim()) {
      throw new AIProviderError(
        "AI_CONFIGURATION_ERROR",
        "GEMINI_MODEL is not configured.",
        false
      );
    }

    this.model = config.model.trim();
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? 30_000;
    this.client = config.client ?? new GoogleGenAI({ apiKey: config.apiKey.trim() });
  }

  getProviderName(): string {
    return "gemini";
  }

  getModelName(): string {
    return this.model;
  }

  async humanize(input: string, options: HumanizeOptions): Promise<AIResponse> {
    const start = Date.now();
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const prompt = buildHumanizationPrompt(input, options.settings);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("Request timed out")), timeoutMs);

    try {
      const response = await Promise.race([
        this.client.models.generateContent({
          model: this.model,
          contents: prompt.userContent,
          config: {
            systemInstruction: prompt.systemInstruction,
            temperature: options.temperature ?? 0.7,
            maxOutputTokens: options.maxOutputTokens ?? 4096,
            abortSignal: controller.signal
          }
        }),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener(
            "abort",
            () => reject(new AIProviderError("AI_TIMEOUT", "AI request timed out.", true)),
            { once: true }
          );
        })
      ]);

      const finishReason = response.candidates?.[0]?.finishReason;
      if (finishReason === "SAFETY" || finishReason === "RECITATION" || finishReason === "BLOCKLIST") {
        throw new AIProviderError(
          "AI_CONTENT_BLOCKED",
          "Content was blocked by provider safety filters.",
          false
        );
      }

      if (typeof response.text !== "string") {
        throw new AIProviderError(
          "AI_INVALID_RESPONSE",
          "AI provider returned a malformed response.",
          true
        );
      }

      const validatedText = validateHumanizedOutput(input, response.text);

      return {
        text: validatedText,
        provider: this.getProviderName(),
        model: this.model,
        inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
        durationMs: Date.now() - start
      };
    } catch (err) {
      if (err instanceof AIProviderError) {
        throw err;
      }
      throw this.normalizeError(err);
    } finally {
      clearTimeout(timer);
    }
  }

  private normalizeError(err: unknown): AIProviderError {
    const status = (err as { status?: number; statusCode?: number }).status ??
      (err as { statusCode?: number }).statusCode;
    const message = err instanceof Error ? err.message : "Unknown provider error";
    const lower = message.toLowerCase();

    if (lower.includes("abort") || lower.includes("timeout")) {
      return new AIProviderError("AI_TIMEOUT", "AI provider request timed out.", true);
    }

    if (lower.includes("quota") || lower.includes("billing")) {
      return new AIProviderError("AI_QUOTA_EXCEEDED", "AI provider quota exceeded.", false);
    }

    if (status === 429 || lower.includes("rate limit") || lower.includes("resource_exhausted")) {
      return new AIProviderError("AI_RATE_LIMITED", "AI provider rate limit exceeded.", true);
    }

    if (status === 401 || status === 403 || lower.includes("api key")) {
      return new AIProviderError(
        "AI_CONFIGURATION_ERROR",
        "AI provider authentication/configuration failed.",
        false
      );
    }

    if (status && status >= 500) {
      return new AIProviderError("AI_UNAVAILABLE", "AI provider is temporarily unavailable.", true);
    }

    return new AIProviderError("AI_UNAVAILABLE", "AI provider request failed.", true);
  }
}
