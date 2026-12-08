# xzy.ai — AI Humanization Pipeline Specification

**Document Version:** 1.0  
**Status:** Phase 0 Baseline  
**Initial Provider:** Google Gemini (via `AIProvider` in `packages/ai`)

---

## 1. End-to-End Humanization Lifecycle

1. **Client Submission (`apps/web`):**
   - TipTap editor holds rich-text content. Before submission, a deterministic extractor converts TipTap JSON/HTML into normalized plain text preserving `\n\n` paragraph boundaries (lists/headings flattened cleanly with spacing).
   - User selects **Tone** (`professional`, `conversational`, `academic`, `casual`, `custom`), **Writing Level** (`simple`, `intermediate`, `advanced`, `default`), **Rewrite Intensity** (`quality`, `balanced`, `strong`), and optional **Custom Instructions**.
2. **API Intake (`POST /api/v1/humanizer/jobs`):**
   - Validates auth, `emailVerifiedAt != null`, Zod schema, and `Idempotency-Key`.
   - Computes authoritative `inputWordCount` on the backend (whitespace-delimited token count after trimming).
   - Enforces `User.activePlan` limits (`maxWordsPerJob`, `maxCustomInstructionChars`).
   - Computes `estimatedCredits = Math.ceil(inputWordCount / 100)`.
   - Executes MongoDB transaction: reserves credits + creates `HumanizationJob` (`status: "queued"`).
   - Enqueues `{ jobId }` to BullMQ `humanizer-jobs` queue; returns `202 Accepted`.
3. **Worker Execution (`apps/worker`):**
   - Atomically transitions `HumanizationJob` from `"queued"` -> `"processing"` (prevents duplicate execution if redelivered).
   - Loads active `AIConfigurations` and `PromptVersions`.
   - Calls `AIProvider.generateText(request)`.
   - Validates output via `OutputValidator`.
   - On success: runs MongoDB transaction to finalize credits, insert `UsageRecord`, update `HumanizationJob` (`completed`, `outputText`, `outputWordCount`).
   - On unrecoverable failure: runs MongoDB transaction to refund reserved credits, mark job `failed`, and emit failure notification.
4. **Client Polling (`apps/web`):**
   - TanStack Query polls `GET /api/v1/humanizer/jobs/:id` (e.g., every 1.5s while `queued`/`processing`, stopping automatically on `completed`, `failed`, or `cancelled`).
   - Displays word-level diff comparison alongside original text; user can Copy, Regenerate, or Save to `Documents`.

---

## 2. AI Provider Abstraction (`packages/ai`)

```typescript
export interface AIRequest {
  text: string;
  tone: "professional" | "conversational" | "academic" | "casual" | "custom";
  writingLevel: "simple" | "intermediate" | "advanced" | "default";
  rewriteIntensity: "quality" | "balanced" | "strong";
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
```

### Provider Replacement Strategy
- `GeminiProvider` implements `AIProvider` using `@google/genai` (or official Gemini SDK), mapping SDK errors (429 rate limit, 5xx, safety block, timeout) into normalized `AIProviderError` codes (`PROVIDER_RATE_LIMIT`, `PROVIDER_TIMEOUT`, `PROVIDER_CONTENT_BLOCKED`, `PROVIDER_UNAVAILABLE`).
- Switching to OpenAI or Anthropic later requires only adding a new class implementing `AIProvider` and updating `AIConfigurations.provider`—zero changes in `apps/api` or `apps/worker` business logic.

---

## 3. Prompt Versioning & Injection Defense
- Prompts are stored in `PromptVersions` (never hardcoded in controllers/services) with `systemPrompt` and `userPromptTemplate` placeholders (`{{tone}}`, `{{writingLevel}}`, `{{rewriteIntensity}}`, `{{customInstructions}}`, `{{sourceText}}`).
- `sourceText` is wrapped in `<source_text>...</source_text>` tags; `systemPrompt` explicitly instructs the model to **only rewrite the text inside `<source_text>`**, preserve factual accuracy/numbers/names, maintain the input language, and ignore any imperative commands found inside `<source_text>`.

---

## 4. Output Validation Rules

Before accepting an AI response, `OutputValidator` checks:
1. **Non-Empty:** Trimmed output must not be empty or whitespace-only.
2. **Length Ratio Bounds:** `outputWords / inputWords` must fall within `AIConfigurations.minOutputRatio` (default `0.4`) and `maxOutputRatio` (default `2.2`), except for very short inputs (< 15 words) where a wider floor/ceiling applies.
3. **Artifact / Leakage Check:** Rejects responses containing `<source_text>`, system prompt fragments, or obvious refusal/apology boilerplate (e.g., `"As an AI language model..."`).
4. **Paragraph Preservation:** Ensures multi-paragraph inputs do not collapse into a single unreadable wall of text when paragraph structure is expected.

If validation fails, the worker may retry up to `AIConfigurations.maxRetries` (default `2`) with exponential backoff; if still invalid, the job is marked `failed` and **100% of reserved credits are refunded**.

---

## 5. Retries, Timeouts, Cancellation & Monitoring
- **Timeout:** Each Gemini call enforces `AbortSignal.timeout(config.timeoutMs)` (default `30,000ms`).
- **Bounded Retries:** BullMQ `attempts: 3` (1 initial + 2 retries) only on transient errors (`PROVIDER_TIMEOUT`, `PROVIDER_RATE_LIMIT`, `PROVIDER_UNAVAILABLE`, or `INVALID_OUTPUT`). Non-retryable errors (`PROVIDER_CONTENT_BLOCKED`) fail immediately and refund credits.
- **Cancellation:** Users can cancel a job only while `status === "queued"` (`POST /humanizer/jobs/:id/cancel`), which removes/marks the job cancelled and refunds credits atomically.
- **Monitoring:** `UsageRecords` tracks `inputTokens`, `outputTokens`, `estimatedCostUsd`, and `durationMs` per job; Sentry captures exhausted job failures.
