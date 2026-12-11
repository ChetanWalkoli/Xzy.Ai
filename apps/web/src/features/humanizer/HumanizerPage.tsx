import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { HumanizationJobStatus } from "@xzy/shared-types";
import { calculateCreditsFromWords, countWords } from "@xzy/validation";
import { DashboardLayout } from "../../components/DashboardLayout";
import { ApiClientError } from "../../lib/api-client";
import { useHumanizerStore } from "../../stores/humanizer.store";
import { authApi } from "../auth/auth.api";
import { billingApi } from "../billing/billing.api";
import { dashboardApi } from "../dashboard/dashboard.api";
import { humanizerApi } from "./humanizer.api";
import { TipTapEditor } from "./TipTapEditor";
import authStyles from "../auth/AuthLayout.module.scss";
import styles from "./HumanizerPages.module.scss";

const ACTIVE_STATUSES = new Set<HumanizationJobStatus>(["PENDING", "QUEUED", "PROCESSING"]);

export function HumanizerPage() {
  const queryClient = useQueryClient();
  const { activeJobId, draftText, settings, setActiveJobId, setDraftText, setSettings } =
    useHumanizerStore();

  const [editableOutput, setEditableOutput] = useState("");
  const [copied, setCopied] = useState(false);
  const [showCompare, setShowCompare] = useState(false);
  const [docTitle, setDocTitle] = useState("");
  const [docSavedMsg, setDocSavedMsg] = useState<string | null>(null);

  const saveDocMutation = useMutation({
    mutationFn: () =>
      dashboardApi.createDocument({
        title: docTitle.trim() || `Humanized Draft (${new Date().toLocaleDateString()})`,
        originalText: resultQuery.data?.result.originalText ?? draftText,
        humanizedText: editableOutput,
        settings,
        sourceJobId: job?.jobId
      }),
    onSuccess: async () => {
      setDocTitle("");
      setDocSavedMsg("Saved to My Documents.");
      await queryClient.invalidateQueries({ queryKey: ["documents"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard", "overview"] });
    }
  });

  const meQuery = useQuery({ queryKey: ["auth", "me"], queryFn: authApi.me });
  const summaryQuery = useQuery({
    queryKey: ["credits", "summary"],
    queryFn: billingApi.getSummary
  });
  const planQuery = useQuery({
    queryKey: ["billing", "plan"],
    queryFn: billingApi.getCurrentPlan
  });

  const statusQuery = useQuery({
    queryKey: ["humanizer", "status", activeJobId],
    queryFn: () => humanizerApi.getStatus(activeJobId!),
    enabled: Boolean(activeJobId),
    refetchInterval: (query) => {
      const status = query.state.data?.job.status;
      if (!status || ACTIVE_STATUSES.has(status)) {
        return 1500;
      }
      return false;
    },
    refetchIntervalInBackground: false
  });

  const job = statusQuery.data?.job ?? null;

  const resultQuery = useQuery({
    queryKey: ["humanizer", "result", activeJobId],
    queryFn: () => humanizerApi.getResult(activeJobId!),
    enabled: Boolean(activeJobId && job?.status === "COMPLETED")
  });

  useEffect(() => {
    if (resultQuery.data?.result.humanizedText) {
      setEditableOutput(resultQuery.data.result.humanizedText);
    }
  }, [resultQuery.data?.result.humanizedText]);

  useEffect(() => {
    if (job && !ACTIVE_STATUSES.has(job.status)) {
      void queryClient.invalidateQueries({ queryKey: ["credits"] });
      void queryClient.invalidateQueries({ queryKey: ["humanizer", "history"] });
    }
  }, [job?.status, job, queryClient]);

  const submitMutation = useMutation({
    mutationFn: () => {
      const key = crypto.randomUUID();
      return humanizerApi.submit({ text: draftText, settings }, key);
    },
    onSuccess: async (data) => {
      setEditableOutput("");
      setShowCompare(false);
      setActiveJobId(data.job.jobId);
      await queryClient.invalidateQueries({ queryKey: ["credits"] });
    }
  });

  const cancelMutation = useMutation({
    mutationFn: () => humanizerApi.cancel(activeJobId!),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["humanizer", "status", activeJobId] });
      await queryClient.invalidateQueries({ queryKey: ["credits"] });
    }
  });

  const inputWords = countWords(draftText);
  const inputChars = draftText.length;
  const estimatedCredits = calculateCreditsFromWords(inputWords);
  const availableCredits = summaryQuery.data?.wallet.availableCredits ?? 0;
  const maxWords = planQuery.data?.plan?.wordLimit ?? 500;
  const emailVerified = meQuery.data?.user.emailVerified ?? false;

  const isRunning = Boolean(job && ACTIVE_STATUSES.has(job.status));
  const exceedsLimit = inputWords > maxWords;
  const insufficientCredits = estimatedCredits > availableCredits;
  const canSubmit =
    emailVerified &&
    inputWords > 0 &&
    !exceedsLimit &&
    !insufficientCredits &&
    !submitMutation.isPending &&
    !isRunning;

  async function handleCopy() {
    if (!editableOutput) return;
    await navigator.clipboard.writeText(editableOutput);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <DashboardLayout title="AI Humanizer">
      <div className={styles.container} style={{ padding: 0 }}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={authStyles.title} style={{ margin: 0 }}>
              AI Humanizer
            </h1>
            <p className={authStyles.subtitle} style={{ margin: "4px 0 0" }}>
              Improve naturalness, flow, and clarity while preserving your original meaning.
            </p>
          </div>
          <Link to="/humanizer/history" className={authStyles.secondaryButton} style={{ lineHeight: "34px", textDecoration: "none" }}>
            View History
          </Link>
        </div>

        {!emailVerified && meQuery.data && (
          <div className={authStyles.alertError} role="alert">
            Verify your email address in <Link to="/security">Account &amp; Security</Link> before
            running humanization jobs.
          </div>
        )}

        <div className={styles.workspaceGrid}>
          {/* LEFT PANEL: INPUT & SETTINGS */}
          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h2 className={styles.panelTitle}>Original Text</h2>
              <button
                type="button"
                className={authStyles.secondaryButton}
                onClick={() => setDraftText("")}
                disabled={!draftText || isRunning}
              >
                Clear
              </button>
            </div>

            <div className={styles.controlsGrid}>
              <div className={authStyles.field}>
                <label htmlFor="hum-tone" className={authStyles.label}>
                  Tone
                </label>
                <select
                  id="hum-tone"
                  className={authStyles.input}
                  value={settings.tone}
                  onChange={(e) =>
                    setSettings({ tone: e.target.value as typeof settings.tone })
                  }
                >
                  <option value="natural">Natural</option>
                  <option value="professional">Professional</option>
                  <option value="casual">Casual</option>
                  <option value="academic">Academic</option>
                </select>
              </div>

              <div className={authStyles.field}>
                <label htmlFor="hum-style" className={authStyles.label}>
                  Style
                </label>
                <select
                  id="hum-style"
                  className={authStyles.input}
                  value={settings.style}
                  onChange={(e) =>
                    setSettings({ style: e.target.value as typeof settings.style })
                  }
                >
                  <option value="balanced">Balanced</option>
                  <option value="conversational">Conversational</option>
                  <option value="concise">Concise</option>
                </select>
              </div>

              <div className={authStyles.field}>
                <label htmlFor="hum-strength" className={authStyles.label}>
                  Strength
                </label>
                <select
                  id="hum-strength"
                  className={authStyles.input}
                  value={settings.strength}
                  onChange={(e) =>
                    setSettings({ strength: e.target.value as typeof settings.strength })
                  }
                >
                  <option value="light">Light</option>
                  <option value="medium">Medium</option>
                  <option value="strong">Strong</option>
                </select>
              </div>
            </div>

            <TipTapEditor value={draftText} onChange={setDraftText} disabled={isRunning} />

            <div className={styles.metaBar}>
              <span>
                Words: <strong className={authStyles.mono}>{inputWords}</strong> / {maxWords} ·
                Characters: <strong className={authStyles.mono}>{inputChars}</strong>
              </span>
              <span>
                Est. cost: <strong className={authStyles.mono}>{estimatedCredits}</strong> credits
              </span>
            </div>

            {exceedsLimit && (
              <div className={authStyles.alertError} role="alert">
                Input exceeds your plan limit of {maxWords} words.
              </div>
            )}
            {!exceedsLimit && insufficientCredits && (
              <div className={authStyles.alertError} role="alert">
                Insufficient credits ({availableCredits} available, {estimatedCredits} estimated).
              </div>
            )}
            {submitMutation.isError && (
              <div className={authStyles.alertError} role="alert">
                {submitMutation.error instanceof ApiClientError
                  ? submitMutation.error.message
                  : "Submission failed."}
              </div>
            )}

            <button
              type="button"
              className={authStyles.button}
              disabled={!canSubmit}
              onClick={() => submitMutation.mutate()}
            >
              {submitMutation.isPending
                ? "Submitting..."
                : isRunning
                  ? `Processing (${job?.status})...`
                  : "Humanize Text"}
            </button>
          </section>

          {/* RIGHT PANEL: OUTPUT & STATUS */}
          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h2 className={styles.panelTitle}>Humanized Output</h2>
              {job && <span className={styles.statusBadge}>{job.status}</span>}
            </div>

            {isRunning && (
              <div className={authStyles.alertSuccess} role="status">
                Job <span className={authStyles.mono}>{job?.jobId}</span> is {job?.status} (
                {job?.progress ?? 0}%)...
                <div style={{ marginTop: "8px" }}>
                  <button
                    type="button"
                    className={authStyles.dangerButton}
                    onClick={() => cancelMutation.mutate()}
                    disabled={cancelMutation.isPending}
                  >
                    {cancelMutation.isPending ? "Cancelling..." : "Cancel Job"}
                  </button>
                </div>
              </div>
            )}

            {job?.status === "FAILED" && (
              <div className={authStyles.alertError} role="alert">
                <div>
                  Processing failed ({job.errorCode ?? "ERROR"}):{" "}
                  {job.errorMessage ?? "Credits have been refunded."}
                </div>
                <div style={{ marginTop: "8px" }}>
                  <button
                    type="button"
                    className={authStyles.secondaryButton}
                    disabled={!canSubmit}
                    onClick={() => submitMutation.mutate()}
                  >
                    Retry
                  </button>
                </div>
              </div>
            )}

            {job?.status === "CANCELLED" && (
              <div className={authStyles.alertError} role="status">
                Job was cancelled and reserved credits were refunded.
              </div>
            )}

            {editableOutput ? (
              <>
                <textarea
                  aria-label="Humanized output text"
                  className={styles.outputTextarea}
                  value={editableOutput}
                  onChange={(e) => setEditableOutput(e.target.value)}
                />

                <div className={styles.metaBar}>
                  <span>
                    Output words:{" "}
                    <strong className={authStyles.mono}>{countWords(editableOutput)}</strong>
                  </span>
                  {resultQuery.data && (
                    <span>
                      Duration:{" "}
                      <strong className={authStyles.mono}>
                        {resultQuery.data.result.processingDurationMs}ms
                      </strong>
                    </span>
                  )}
                </div>

                <div className={styles.actionsRow}>
                  <button type="button" className={authStyles.button} onClick={handleCopy}>
                    {copied ? "Copied!" : "Copy Output"}
                  </button>
                  <button
                    type="button"
                    className={authStyles.secondaryButton}
                    onClick={() => setDraftText(editableOutput)}
                  >
                    Replace Input
                  </button>
                  <button
                    type="button"
                    className={authStyles.secondaryButton}
                    onClick={() => setShowCompare((prev) => !prev)}
                  >
                    {showCompare ? "Hide Compare" : "Compare"}
                  </button>
                  <button
                    type="button"
                    className={authStyles.secondaryButton}
                    onClick={() => {
                      setEditableOutput("");
                      setDocSavedMsg(null);
                      setActiveJobId(null);
                    }}
                  >
                    Clear Result
                  </button>
                </div>

                <form
                  style={{ display: "flex", gap: "8px", marginTop: "12px", flexWrap: "wrap" }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    setDocSavedMsg(null);
                    saveDocMutation.mutate();
                  }}
                >
                  <input
                    aria-label="Document title"
                    className={authStyles.input}
                    style={{ flex: 1, minWidth: "180px" }}
                    placeholder="Document title (optional)"
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                  />
                  <button
                    type="submit"
                    className={authStyles.secondaryButton}
                    style={{ width: "auto", padding: "0 14px" }}
                    disabled={saveDocMutation.isPending}
                  >
                    {saveDocMutation.isPending ? "Saving..." : "Save as Document"}
                  </button>
                </form>
                {docSavedMsg && (
                  <div className={authStyles.alertSuccess} role="status" style={{ marginTop: "8px" }}>
                    {docSavedMsg}{" "}
                    <Link to="/documents" style={{ color: "inherit", fontWeight: 600 }}>
                      View in My Documents
                    </Link>
                  </div>
                )}

                {showCompare && resultQuery.data && (
                  <div className={styles.compareBox}>
                    <div>
                      <strong>Original</strong>
                      <p>{resultQuery.data.result.originalText}</p>
                    </div>
                    <div>
                      <strong>Humanized</strong>
                      <p>{editableOutput}</p>
                    </div>
                  </div>
                )}
              </>
            ) : (
              !isRunning && (
                <div className={styles.emptyOutput}>
                  Submit text on the left to generate a natural, readable rewrite.
                </div>
              )
            )}
          </section>
        </div>
      </div>
    </DashboardLayout>
  );
}
