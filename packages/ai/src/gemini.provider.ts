import { GoogleGenAI } from "@google/genai";
import { buildHumanizationPrompt, buildRevisionPrompt, type BuiltPrompt } from "./prompt-builder.js";
import { validateHumanizedOutput } from "./output-validator.js";
import { evaluateHumanizationQuality } from "./quality-evaluator.js";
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
  qualityEvalEnabled?: boolean;
  client?: GeminiClientLike;
}

export class GeminiProvider implements AIProvider {
  private readonly model: string;
  private readonly defaultTimeoutMs: number;
  private readonly qualityEvalEnabled: boolean;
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
    this.qualityEvalEnabled = config.qualityEvalEnabled ?? false;
    this.client = config.client ?? new GoogleGenAI({ apiKey: config.apiKey.trim() });
  }

  getProviderName(): string {
    return "gemini";
  }

  getModelName(): string {
    return this.model;
  }

  private async callModel(
    prompt: BuiltPrompt,
    options: HumanizeOptions,
    timeoutMs: number
  ): Promise<{ rawText: string; inputTokens: number; outputTokens: number }> {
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

      return {
        rawText: response.text,
        inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async humanize(input: string, options: HumanizeOptions): Promise<AIResponse> {
    const start = Date.now();
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const evalEnabled = options.enableQualityEval ?? this.qualityEvalEnabled;

    try {
      const prompt = buildHumanizationPrompt(input, options.settings);
      const firstCall = await this.callModel(prompt, options, timeoutMs);
      let finalText = validateHumanizedOutput(input, firstCall.rawText);
      let totalInputTokens = firstCall.inputTokens;
      let totalOutputTokens = firstCall.outputTokens;
      let revisionAttempted = false;
      let qualityIssues: string[] | undefined;

      if (evalEnabled) {
        const evalResult = evaluateHumanizationQuality(input, finalText, options.settings);
        if (!evalResult.passed) {
          qualityIssues = evalResult.issues;
          revisionAttempted = true;
          const revisionPrompt = buildRevisionPrompt(
            input,
            finalText,
            options.settings,
            evalResult.issues
          );
          const secondCall = await this.callModel(revisionPrompt, options, timeoutMs);
          finalText = validateHumanizedOutput(input, secondCall.rawText);
          totalInputTokens += secondCall.inputTokens;
          totalOutputTokens += secondCall.outputTokens;
        }
      }

      return {
        text: finalText,
        provider: this.getProviderName(),
        model: this.model,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        durationMs: Date.now() - start,
        revisionAttempted,
        qualityIssues
      };
    } catch (err) {
      const normalized = err instanceof AIProviderError ? err : this.normalizeError(err);
      console.error(
        JSON.stringify({
          service: "ai:gemini",
          event: "provider_error",
          provider: this.getProviderName(),
          model: this.model,
          correlationId: options.correlationId ?? null,
          errorCode: normalized.code,
          httpStatus: normalized.httpStatus ?? null,
          providerErrorCode: normalized.providerErrorCode ?? null,
          retryable: normalized.retryable
        })
      );
      throw normalized;
    }
  }

  private extractErrorMetadata(err: unknown): {
    httpStatus?: number;
    providerErrorCode?: string;
    message: string;
  } {
    const raw = err as {
      status?: unknown;
      statusCode?: unknown;
      code?: unknown;
      message?: unknown;
    };
    const message = err instanceof Error ? err.message : String(raw?.message ?? "Unknown provider error");

    let httpStatus =
      typeof raw?.status === "number"
        ? raw.status
        : typeof raw?.statusCode === "number"
          ? raw.statusCode
          : undefined;
    let providerErrorCode = typeof raw?.code === "string" ? raw.code : undefined;

    if (httpStatus === undefined) {
      const statusMatch = message.match(/got status:\s*(\d{3})/i);
      if (statusMatch?.[1]) {
        httpStatus = Number(statusMatch[1]);
      }
    }

    const jsonStart = message.indexOf("{");
    if (jsonStart !== -1) {
      try {
        const parsed = JSON.parse(message.slice(jsonStart)) as {
          error?: { code?: unknown; status?: unknown };
        };
        if (httpStatus === undefined && typeof parsed?.error?.code === "number") {
          httpStatus = parsed.error.code;
        }
        if (providerErrorCode === undefined && typeof parsed?.error?.status === "string") {
          providerErrorCode = parsed.error.status;
        }
      } catch {
        // Ignore non-JSON suffixes in error messages
      }
    }

    return { httpStatus, providerErrorCode, message };
  }

  private normalizeError(err: unknown): AIProviderError {
    const { httpStatus, providerErrorCode, message } = this.extractErrorMetadata(err);
    const lower = message.toLowerCase();
    const details = { httpStatus, providerErrorCode };

    if (
      httpStatus === 408 ||
      httpStatus === 504 ||
      providerErrorCode === "DEADLINE_EXCEEDED" ||
      lower.includes("abort") ||
      lower.includes("timeout")
    ) {
      return new AIProviderError("AI_TIMEOUT", "AI provider request timed out.", true, details);
    }

    if (lower.includes("quota") || lower.includes("billing")) {
      return new AIProviderError("AI_QUOTA_EXCEEDED", "AI provider quota exceeded.", false, details);
    }

    if (
      httpStatus === 429 ||
      providerErrorCode === "RESOURCE_EXHAUSTED" ||
      lower.includes("rate limit")
    ) {
      return new AIProviderError("AI_RATE_LIMITED", "AI provider rate limit exceeded.", true, details);
    }

    if (
      lower.includes("safety") ||
      lower.includes("prohibited") ||
      lower.includes("blocked")
    ) {
      return new AIProviderError(
        "AI_CONTENT_BLOCKED",
        "Content was blocked by provider safety filters.",
        false,
        details
      );
    }

    if (
      httpStatus === 404 ||
      providerErrorCode === "NOT_FOUND" ||
      lower.includes("no longer available") ||
      lower.includes("not found")
    ) {
      return new AIProviderError(
        "AI_CONFIGURATION_ERROR",
        `Configured AI model (${this.model}) is unavailable or not found.`,
        false,
        details
      );
    }

    if (
      httpStatus === 400 ||
      httpStatus === 401 ||
      httpStatus === 403 ||
      providerErrorCode === "UNAUTHENTICATED" ||
      providerErrorCode === "PERMISSION_DENIED" ||
      providerErrorCode === "INVALID_ARGUMENT" ||
      providerErrorCode === "FAILED_PRECONDITION" ||
      lower.includes("api key")
    ) {
      return new AIProviderError(
        "AI_CONFIGURATION_ERROR",
        "AI provider authentication/configuration failed.",
        false,
        details
      );
    }

    if (httpStatus !== undefined && httpStatus >= 500) {
      return new AIProviderError(
        "AI_UNAVAILABLE",
        "AI provider is temporarily unavailable.",
        true,
        details
      );
    }

    return new AIProviderError("AI_UNAVAILABLE", "AI provider request failed.", true, details);
  }
}
