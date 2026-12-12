import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createDeletionRequestSchema } from "@xzy/validation";
import { DashboardLayout } from "../../components/DashboardLayout";
import { ApiClientError } from "../../lib/api-client";
import { useAuthUiStore } from "../../stores/auth.store";
import { privacyApi } from "./privacy.api";
import styles from "../dashboard/DashboardPages.module.scss";

const STATUS_LABELS: Record<string, string> = {
  requested: "Requested (pending background processing)",
  processing: "Processing",
  completed: "Completed",
  cancelled: "Cancelled",
  failed: "Failed"
};

export function PrivacyPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setSessionNotice = useAuthUiStore((s) => s.setSessionNotice);

  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [reason, setReason] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const deletionQuery = useQuery({
    queryKey: ["privacy", "deletionRequest"],
    queryFn: privacyApi.getDeletionRequest,
    retry: false
  });

  useEffect(() => {
    if (!deleteModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDeleteModalOpen(false);
        setPassword("");
        setConfirmText("");
        setDeleteError(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteModalOpen]);

  const exportMutation = useMutation({
    mutationFn: privacyApi.downloadExport,
    onMutate: () => {
      setExportSuccess(null);
      setExportError(null);
    },
    onSuccess: ({ filename }) => {
      setExportSuccess(`Export ready: downloaded ${filename}.`);
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.status === 401) {
        setSessionNotice("Your session expired. Please sign in again to export your data.");
        queryClient.clear();
        navigate("/login", { replace: true });
        return;
      }
      if (err instanceof ApiClientError && err.status === 429) {
        setExportError(
          "You have reached the hourly data export limit. Please wait before trying again."
        );
        return;
      }
      setExportError(
        err instanceof ApiClientError ? err.message : "Could not export your personal data."
      );
    }
  });

  const deleteMutation = useMutation({
    mutationFn: privacyApi.requestDeletion,
    onSuccess: () => {
      setPassword("");
      setConfirmText("");
      setReason("");
      setDeleteError(null);
      setDeleteModalOpen(false);
      setSessionNotice(
        "Your account deletion request has been submitted and all active sessions have been signed out."
      );
      queryClient.clear();
      navigate("/login", { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.code === "INVALID_CREDENTIALS") {
        setDeleteError("Incorrect current password. Please try again.");
        return;
      }
      if (err instanceof ApiClientError && err.status === 401) {
        setPassword("");
        setConfirmText("");
        setDeleteModalOpen(false);
        setSessionNotice("Your session expired. Please sign in again.");
        queryClient.clear();
        navigate("/login", { replace: true });
        return;
      }
      if (err instanceof ApiClientError && err.status === 429) {
        setDeleteError("Too many deletion requests. Please wait before trying again.");
        return;
      }
      setDeleteError(
        err instanceof ApiClientError ? err.message : "Could not submit account deletion request."
      );
    }
  });

  function closeDeleteModal() {
    if (deleteMutation.isPending) return;
    setDeleteModalOpen(false);
    setPassword("");
    setConfirmText("");
    setDeleteError(null);
  }

  function handleConfirmDeletion(e: FormEvent) {
    e.preventDefault();
    setDeleteError(null);
    const parsed = createDeletionRequestSchema.safeParse({
      password,
      confirmText,
      ...(reason.trim() ? { reason: reason.trim() } : {})
    });
    if (!parsed.success) {
      setDeleteError(parsed.error.issues[0]?.message ?? "Please check your confirmation details.");
      return;
    }
    deleteMutation.mutate(parsed.data);
  }

  const deletionRequest = deletionQuery.data ?? null;
  const hasActiveDeletion =
    deletionRequest?.status === "requested" || deletionRequest?.status === "processing";

  return (
    <DashboardLayout title="Privacy & Data Controls">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>Privacy &amp; Data Controls</h1>
            <p className={styles.subtitle}>
              Export your personal data, review deletion request status, or request permanent
              account deletion.
            </p>
          </div>
        </div>

        {/* Section A: Personal Data Export */}
        <section className={styles.panel} aria-labelledby="privacy-export-heading">
          <div className={styles.panelHeader}>
            <div>
              <h2 id="privacy-export-heading" className={styles.panelTitle}>
                Personal Data Export
              </h2>
              <p className={styles.subtitle}>
                Download a JSON copy of your profile, active session metadata, plans, credit wallet
                and ledger, payment records, saved documents, humanization history, notifications,
                and public support conversations. Passwords, MFA secrets, and internal admin notes
                are never included.
              </p>
            </div>
          </div>

          {exportSuccess && (
            <div
              role="status"
              style={{
                padding: "10px 14px",
                borderRadius: "6px",
                background: "var(--status-success-bg)",
                color: "var(--status-success-text)",
                fontSize: "13px",
                marginBottom: "12px"
              }}
            >
              {exportSuccess}
            </div>
          )}

          {exportError && (
            <div className={styles.errorBanner} role="alert" style={{ marginBottom: "12px" }}>
              <span>{exportError}</span>
            </div>
          )}

          <button
            type="button"
            className={styles.primaryButton}
            disabled={exportMutation.isPending}
            onClick={() => exportMutation.mutate()}
          >
            {exportMutation.isPending ? "Preparing export..." : "Download My Data"}
          </button>
        </section>

        {/* Section C: Deletion Request Status */}
        <section className={styles.panel} aria-labelledby="privacy-status-heading">
          <div className={styles.panelHeader}>
            <h2 id="privacy-status-heading" className={styles.panelTitle}>
              Deletion Request Status
            </h2>
          </div>

          {deletionQuery.isLoading ? (
            <div className={styles.skeleton} aria-label="Loading deletion status" />
          ) : deletionQuery.isError ? (
            <div className={styles.errorBanner} role="alert">
              <span>Could not load deletion request status.</span>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => void deletionQuery.refetch()}
              >
                Retry
              </button>
            </div>
          ) : !deletionRequest ? (
            <p className={styles.emptyState}>No account deletion request on file.</p>
          ) : (
            <div className={styles.list}>
              <div className={styles.listRow}>
                <span>Status</span>
                <strong>{STATUS_LABELS[deletionRequest.status] ?? deletionRequest.status}</strong>
              </div>
              <div className={styles.listRow}>
                <span>Requested At</span>
                <span>{new Date(deletionRequest.createdAt).toLocaleString()}</span>
              </div>
              <div className={styles.listRow}>
                <span>Scheduled For</span>
                <span>{new Date(deletionRequest.scheduledFor).toLocaleString()}</span>
              </div>
              {deletionRequest.completedAt && (
                <div className={styles.listRow}>
                  <span>Completed At</span>
                  <span>{new Date(deletionRequest.completedAt).toLocaleString()}</span>
                </div>
              )}
              {deletionRequest.reason && (
                <div className={styles.listRow}>
                  <span>Reason</span>
                  <span>{deletionRequest.reason}</span>
                </div>
              )}
              {deletionRequest.summary && (
                <div className={styles.listRow}>
                  <span>Processing Summary</span>
                  <span>
                    {deletionRequest.summary.documentsDeleted} documents deleted ·{" "}
                    {deletionRequest.summary.jobsScrubbed} jobs scrubbed ·{" "}
                    {deletionRequest.summary.sessionsRevoked} sessions revoked
                  </span>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Section D: Privacy Information */}
        <section className={styles.panel} aria-labelledby="privacy-info-heading">
          <h2 id="privacy-info-heading" className={styles.panelTitle}>
            How Your Data Is Handled
          </h2>
          <div className={styles.list} style={{ marginTop: "12px" }}>
            <div className={styles.listRow}>
              <div>
                <strong>Exported data</strong>
                <div className={styles.subtitle}>
                  Profile details, session metadata, plans, credit history, payment history, saved
                  documents, humanization history, notifications, and your public support messages.
                </div>
              </div>
            </div>
            <div className={styles.listRow}>
              <div>
                <strong>Deleted on account deletion</strong>
                <div className={styles.subtitle}>
                  Saved documents, notifications, generated humanization output results, and active
                  sessions are permanently removed or revoked.
                </div>
              </div>
            </div>
            <div className={styles.listRow}>
              <div>
                <strong>Anonymized on account deletion</strong>
                <div className={styles.subtitle}>
                  Your account profile (name, email, credentials, and MFA configuration),
                  humanization input text, and user-authored support message content are anonymized
                  or redacted.
                </div>
              </div>
            </div>
            <div className={styles.listRow}>
              <div>
                <strong>Records retained in anonymized form</strong>
                <div className={styles.subtitle}>
                  Payment records, append-only credit ledger entries, and system audit logs may be
                  retained in anonymized form for accounting, billing reconciliation, and statutory
                  record-keeping obligations.
                </div>
              </div>
            </div>
            <div className={styles.listRow}>
              <div>
                <strong>Privacy Policy &amp; Support</strong>
                <div className={styles.subtitle}>
                  The published Privacy Policy will be available on the xzy.ai website prior to
                  commercial launch. For privacy-related questions, please contact our team via{" "}
                  <Link to="/support">Help &amp; Support</Link>.
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section B: Destructive Account Deletion */}
        <section
          className={styles.panel}
          aria-labelledby="privacy-delete-heading"
          style={{ borderColor: "var(--status-error-text)" }}
        >
          <div className={styles.panelHeader}>
            <div>
              <h2
                id="privacy-delete-heading"
                className={styles.panelTitle}
                style={{ color: "var(--status-error-text)" }}
              >
                Delete Account
              </h2>
              <p className={styles.subtitle}>
                Submitting a deletion request immediately revokes all active sessions and signs you
                out. Background processing then deletes your saved documents, notifications, and
                humanization outputs, scrubs personal text, and permanently anonymizes your profile.
                Anonymized financial and audit records remain retained for accounting and statutory
                compliance.
              </p>
            </div>
          </div>

          <button
            type="button"
            className={styles.dangerButton}
            disabled={hasActiveDeletion}
            onClick={() => {
              setDeleteError(null);
              setDeleteModalOpen(true);
            }}
          >
            {hasActiveDeletion ? "Deletion Request Already Active" : "Request Account Deletion"}
          </button>
        </section>
      </div>

      {deleteModalOpen && (
        <div className={styles.modalBackdrop} role="presentation" onClick={closeDeleteModal}>
          <div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              id="delete-account-modal-title"
              className={styles.panelTitle}
              style={{ color: "var(--status-error-text)" }}
            >
              Confirm Permanent Account Deletion
            </h2>
            <p className={styles.subtitle} style={{ marginTop: "6px" }}>
              This action cannot be undone. All active sessions will be revoked immediately and you
              will be signed out.
            </p>

            <form onSubmit={handleConfirmDeletion} className={styles.stack} style={{ gap: "12px", marginTop: "14px" }}>
              <label style={{ fontSize: "13px" }}>
                Current password
                <input
                  type="password"
                  autoComplete="current-password"
                  className={styles.input}
                  style={{ width: "100%", marginTop: "4px", boxSizing: "border-box" }}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </label>

              <label style={{ fontSize: "13px" }}>
                Type <strong>DELETE</strong> to confirm
                <input
                  type="text"
                  autoComplete="off"
                  className={styles.input}
                  style={{ width: "100%", marginTop: "4px", boxSizing: "border-box" }}
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder="DELETE"
                  required
                />
              </label>

              <label style={{ fontSize: "13px" }}>
                Reason (optional)
                <textarea
                  className={styles.input}
                  style={{ width: "100%", minHeight: "68px", marginTop: "4px", boxSizing: "border-box" }}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  placeholder="Optional feedback..."
                />
              </label>

              {deleteError && (
                <div className={styles.errorBanner} role="alert">
                  <span>{deleteError}</span>
                </div>
              )}

              <div className={styles.modalActions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={closeDeleteModal}
                  disabled={deleteMutation.isPending}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={styles.dangerButton}
                  disabled={
                    deleteMutation.isPending ||
                    password.length === 0 ||
                    confirmText !== "DELETE"
                  }
                >
                  {deleteMutation.isPending ? "Submitting..." : "Confirm Permanent Deletion"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
