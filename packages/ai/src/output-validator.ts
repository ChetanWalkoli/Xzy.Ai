import { countWords } from "@xzy/validation";
import {
  detectAwkwardExpressions,
  extractContentKeywords,
  extractNumericAnchors,
  extractUrlAnchors,
  splitNormalizedSentences
} from "./quality-evaluator.js";
import { AIProviderError } from "./types.js";

const LEAKAGE_PATTERNS = [
  /<\/?source_text>/i,
  /<\/?draft_text>/i,
  /you are an expert editorial (?:writer|reviewer) for xzy\.ai/i,
  /as an ai language model/i,
  /i cannot fulfill this request/i,
  /^(?:here is|here's) the rewritten text\s*:/i
];

export interface OutputValidationOptions {
  minLengthRatio?: number;
  maxLengthRatio?: number;
  allowConceptDrift?: boolean;
}

function countSentenceOccurrences(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const sentence of splitNormalizedSentences(text)) {
    const normalized = sentence.toLowerCase().replace(/[^a-z0-9\s]/g, "").trim();
    if (countWords(normalized) >= 4) {
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    }
  }
  return counts;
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

  // Excessive length changes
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

  // Repeated sentences not present as repeats in input
  const inputSentenceCounts = countSentenceOccurrences(inputText);
  const outputSentenceCounts = countSentenceOccurrences(trimmed);
  for (const [sentence, outCount] of outputSentenceCounts.entries()) {
    const inCount = inputSentenceCounts.get(sentence) ?? 0;
    if (outCount > 1 && outCount > inCount) {
      throw new AIProviderError(
        "AI_INVALID_RESPONSE",
        "AI provider output contained repeated sentences.",
        true
      );
    }
  }

  // Unsupported URL additions or dropped URLs
  const inputUrls = extractUrlAnchors(inputText);
  const outputUrls = extractUrlAnchors(trimmed);
  if (inputUrls.some((url) => !trimmed.includes(url))) {
    throw new AIProviderError(
      "AI_INVALID_RESPONSE",
      "AI provider output dropped a required URL from the source text.",
      true
    );
  }
  if (outputUrls.some((url) => !inputUrls.includes(url))) {
    throw new AIProviderError(
      "AI_INVALID_RESPONSE",
      "AI provider output introduced an unsupported URL.",
      true
    );
  }

  // Meaning-changing numeric additions (numbers/percentages not in source)
  const inputNumbers = extractNumericAnchors(inputText);
  const outputNumbers = extractNumericAnchors(trimmed);
  if (outputNumbers.some((num) => !inputNumbers.includes(num))) {
    throw new AIProviderError(
      "AI_INVALID_RESPONSE",
      "AI provider output introduced unsupported numeric claims.",
      true
    );
  }

  // Awkward collocations / broken fixed expressions / duplicate adjacent words
  const awkwardIssues = detectAwkwardExpressions(inputText, trimmed);
  if (awkwardIssues.length > 0) {
    throw new AIProviderError(
      "AI_INVALID_RESPONSE",
      `AI provider output contained awkward phrasing: ${awkwardIssues[0]}.`,
      true
    );
  }

  // Concept preservation beyond simplistic word overlap
  if (!options.allowConceptDrift) {
    const inputKeywords = extractContentKeywords(inputText);
    if (inputKeywords.size >= 8) {
      const outputKeywords = extractContentKeywords(trimmed);
      let retained = 0;
      for (const kw of inputKeywords) {
        if (outputKeywords.has(kw)) retained += 1;
      }
      const coverage = retained / inputKeywords.size;
      if (coverage < 0.15) {
        throw new AIProviderError(
          "AI_INVALID_RESPONSE",
          "AI provider output failed meaning-preservation check.",
          true
        );
      }
    }
  }

  return trimmed;
}
