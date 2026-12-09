import { countWords } from "@xzy/validation";
import { AIProviderError } from "./types.js";

const LEAKAGE_PATTERNS = [
  /<\/?source_text>/i,
  /you are an expert editorial writer for xzy\.ai/i,
  /as an ai language model/i,
  /i cannot fulfill this request/i
];

export interface OutputValidationOptions {
  minLengthRatio?: number;
  maxLengthRatio?: number;
}

export function validateHumanizedOutput(
  inputText: string,
  outputText: string,
  options: OutputValidationOptions = {}
): string {
  const trimmed = outputText.trim();
  if (!trimmed) {
    throw new AIProviderError("AI_INVALID_RESPONSE", "AI provider returned empty output.", true);
  }

  for (const pattern of LEAKAGE_PATTERNS) {
    if (pattern.test(trimmed)) {
      throw new AIProviderError(
        "AI_INVALID_RESPONSE",
        "AI provider output failed safety/prompt-leakage validation.",
        true
      );
    }
  }

  const inputWords = countWords(inputText);
  const outputWords = countWords(trimmed);

  if (outputWords === 0) {
    throw new AIProviderError("AI_INVALID_RESPONSE", "AI provider returned zero words.", true);
  }

  if (inputWords >= 15) {
    const minRatio = options.minLengthRatio ?? 0.35;
    const maxRatio = options.maxLengthRatio ?? 2.5;
    const ratio = outputWords / inputWords;

    if (ratio < minRatio || ratio > maxRatio) {
      throw new AIProviderError(
        "AI_INVALID_RESPONSE",
        `AI provider output length ratio (${ratio.toFixed(2)}) outside acceptable bounds.`,
        true
      );
    }
  }

  return trimmed;
}
