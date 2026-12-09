import type { HumanizationSettings } from "@xzy/shared-types";
import { countWords } from "@xzy/validation";

export interface QualityEvaluationResult {
  passed: boolean;
  issues: string[];
  checks: {
    meaningPreserved: boolean;
    readabilityOk: boolean;
    naturalExpressionOk: boolean;
    toneConsistent: boolean;
    noExcessiveRepetition: boolean;
    noUnsupportedAdditions: boolean;
  };
}

const AI_CLICHE_PHRASES = [
  "in today's fast-paced world",
  "in today's digital age",
  "it is important to note",
  "it is worth noting",
  "delve into",
  "rich tapestry",
  "testament to",
  "in conclusion,",
  "furthermore,",
  "moreover,"
];

const STOPWORDS = new Set([
  "about", "above", "after", "again", "against", "between", "could", "during",
  "every", "first", "found", "their", "there", "these", "thing", "those",
  "through", "under", "where", "which", "while", "would", "should", "other",
  "being", "having", "because", "before", "since", "until", "without"
]);

export function extractNumericAnchors(text: string): string[] {
  return Array.from(new Set(text.match(/\b\d+(?:[.,]\d+)?%?\b/g) ?? []));
}

export function extractUrlAnchors(text: string): string[] {
  return Array.from(new Set(text.match(/https?:\/\/[^\s)>\]"']+/gi) ?? []));
}

export function extractContentKeywords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z]{4,}/g) ?? [];
  return new Set(words.filter((w) => !STOPWORDS.has(w)));
}

const AWKWARD_COLLOCATION_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\bat\s+the\s+same\s+(?:[a-z]+\s+){1,2}time\b/i,
    reason: "Inserted unexpected modifier inside fixed phrase 'at the same time'"
  },
  {
    pattern: /\bon\s+the\s+(?:[a-z]+\s+){1,2}other\s+hand\b/i,
    reason: "Inserted unexpected modifier inside fixed phrase 'on the other hand'"
  },
  {
    pattern: /\bin\s+the\s+(?:[a-z]+\s+){1,2}long\s+run\b/i,
    reason: "Inserted unexpected modifier inside fixed phrase 'in the long run'"
  },
  {
    pattern: /\bas\s+a\s+(?:[a-z]+\s+){1,2}result\b/i,
    reason: "Inserted unexpected modifier inside fixed phrase 'as a result'"
  },
  {
    pattern: /\b(?:very|extremely|truly|deeply|utterly|highly)\s+(?:very|extremely|truly|deeply|utterly|highly)\b/i,
    reason: "Stacked redundant intensifiers"
  },
  {
    pattern: /\b([a-z]{2,})\s+\1\b/i,
    reason: "Repeated adjacent word"
  }
];

export function detectAwkwardExpressions(inputText: string, outputText: string): string[] {
  const issues: string[] = [];
  for (const { pattern, reason } of AWKWARD_COLLOCATION_PATTERNS) {
    const outMatch = outputText.match(pattern);
    if (outMatch && !pattern.test(inputText)) {
      issues.push(`${reason} ("${outMatch[0]}")`);
    }
  }
  return issues;
}

export function splitNormalizedSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function evaluateHumanizationQuality(
  inputText: string,
  outputText: string,
  settings: HumanizationSettings
): QualityEvaluationResult {
  const issues: string[] = [];
  const lowerInput = inputText.toLowerCase();
  const lowerOutput = outputText.toLowerCase();

  // 1. Meaning preservation (numeric/URL anchors + content keyword coverage)
  let meaningPreserved = true;
  const inputNumbers = extractNumericAnchors(inputText);
  const missingNumbers = inputNumbers.filter((n) => !outputText.includes(n));
  if (missingNumbers.length > 0) {
    meaningPreserved = false;
    issues.push(`Missing original numeric value(s): ${missingNumbers.slice(0, 3).join(", ")}`);
  }

  const inputUrls = extractUrlAnchors(inputText);
  const missingUrls = inputUrls.filter((u) => !outputText.includes(u));
  if (missingUrls.length > 0) {
    meaningPreserved = false;
    issues.push("Missing original URL(s)");
  }

  const inputKeywords = extractContentKeywords(inputText);
  const outputKeywords = extractContentKeywords(outputText);
  if (inputKeywords.size >= 6) {
    let retained = 0;
    for (const kw of inputKeywords) {
      if (outputKeywords.has(kw)) retained += 1;
    }
    const coverage = retained / inputKeywords.size;
    const minCoverage = settings.strength === "strong" ? 0.2 : 0.35;
    if (coverage < minCoverage) {
      meaningPreserved = false;
      issues.push("Output drifted too far from original key concepts");
    }
  }

  // 2. Unsupported additions (new URLs or new numbers not in source)
  let noUnsupportedAdditions = true;
  const outputNumbers = extractNumericAnchors(outputText);
  const addedNumbers = outputNumbers.filter((n) => !inputNumbers.includes(n));
  if (addedNumbers.length > 0) {
    noUnsupportedAdditions = false;
    issues.push(`Introduced unsupported number(s): ${addedNumbers.slice(0, 3).join(", ")}`);
  }

  const outputUrls = extractUrlAnchors(outputText);
  const addedUrls = outputUrls.filter((u) => !inputUrls.includes(u));
  if (addedUrls.length > 0) {
    noUnsupportedAdditions = false;
    issues.push("Introduced unsupported URL(s)");
  }

  // 3. Natural expression (avoid newly introduced AI cliché phrasing or awkward collocations)
  let naturalExpressionOk = true;
  const introducedCliches = AI_CLICHE_PHRASES.filter(
    (phrase) => lowerOutput.includes(phrase) && !lowerInput.includes(phrase)
  );
  if (introducedCliches.length > 0) {
    naturalExpressionOk = false;
    issues.push(`Introduced generic AI phrasing (${introducedCliches[0]})`);
  }

  const awkwardIssues = detectAwkwardExpressions(inputText, outputText);
  if (awkwardIssues.length > 0) {
    naturalExpressionOk = false;
    issues.push(...awkwardIssues);
  }

  // Flag near-verbatim copy on medium/strong rewrites of longer inputs
  if (
    (settings.strength === "medium" || settings.strength === "strong") &&
    countWords(inputText) >= 20 &&
    outputText.trim().toLowerCase() === inputText.trim().toLowerCase()
  ) {
    naturalExpressionOk = false;
    issues.push("Output remained identical to source despite medium/strong rewrite strength");
  }

  // 4. Repetition (duplicate sentences or excessive repeated sentence starters)
  let noExcessiveRepetition = true;
  const sentences = splitNormalizedSentences(outputText);
  const seenSentences = new Set<string>();
  for (const sentence of sentences) {
    const norm = sentence.toLowerCase().replace(/[^a-z0-9\s]/g, "").trim();
    if (countWords(norm) >= 4) {
      if (seenSentences.has(norm)) {
        noExcessiveRepetition = false;
        issues.push("Contains repeated sentences");
        break;
      }
      seenSentences.add(norm);
    }
  }

  // 5. Readability (flag extreme run-on sentences)
  let readabilityOk = true;
  if (sentences.length > 0) {
    const avgWords = countWords(outputText) / sentences.length;
    if (avgWords > 42) {
      readabilityOk = false;
      issues.push("Sentences are overly long and hard to read");
    }
  }

  // 6. Tone / style consistency
  let toneConsistent = true;
  if (settings.tone === "academic" && /\b(don't|can't|won't|it's|they're|we're)\b/i.test(outputText)) {
    if (!/\b(don't|can't|won't|it's|they're|we're)\b/i.test(inputText)) {
      toneConsistent = false;
      issues.push("Academic tone introduced informal contractions");
    }
  }
  if (settings.style === "concise" && countWords(inputText) >= 20) {
    const ratio = countWords(outputText) / countWords(inputText);
    if (ratio > 1.3) {
      toneConsistent = false;
      issues.push("Concise style expanded length instead of tightening prose");
    }
  }

  return {
    passed: issues.length === 0,
    issues,
    checks: {
      meaningPreserved,
      readabilityOk,
      naturalExpressionOk,
      toneConsistent,
      noExcessiveRepetition,
      noUnsupportedAdditions
    }
  };
}
