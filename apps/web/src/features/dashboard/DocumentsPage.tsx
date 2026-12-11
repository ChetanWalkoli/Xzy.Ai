import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SavedDocumentDto } from "@xzy/shared-types";
import { DashboardLayout } from "../../components/DashboardLayout";
import { ApiClientError } from "../../lib/api-client";
import { useHumanizerStore } from "../../stores/humanizer.store";
import { dashboardApi } from "./dashboard.api";
import authStyles from "../auth/AuthLayout.module.scss";
import billingStyles from "../billing/BillingPages.module.scss";
import styles from "./DashboardPages.module.scss";

export function DocumentsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setDraftText = useHumanizerStore((s) => s.setDraftText);

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [selectedDoc, setSelectedDoc] = useState<SavedDocumentDto | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SavedDocumentDto | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const docsQuery = useQuery({
    queryKey: ["documents", page, search],
    queryFn: () => dashboardApi.listDocuments({ page, limit: 10, search })
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      dashboardApi.updateDocument(id, { title }),
    onSuccess: async (updated) => {
      setSelectedDoc(updated);
      setFeedback("Document renamed.");
      await queryClient.invalidateQueries({ queryKey: ["documents"] });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => dashboardApi.deleteDocument(id),
    onSuccess: async () => {
      if (selectedDoc && deleteTarget && selectedDoc.id === deleteTarget.id) {
        setSelectedDoc(null);
      }
      setDeleteTarget(null);
      setFeedback("Document deleted.");
      await queryClient.invalidateQueries({ queryKey: ["documents"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard", "overview"] });
    }
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && deleteTarget) {
        setDeleteTarget(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteTarget]);

  const docs = docsQuery.data?.documents ?? [];
  const pagination = docsQuery.data?.pagination;

  return (
    <DashboardLayout title="My Documents">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>My Documents</h1>
            <p className={styles.subtitle}>
              Review, rename, reopen, or delete your saved humanization documents.
            </p>
          </div>
          <Link
            to="/humanizer"
            className={authStyles.button}
            style={{ width: "auto", padding: "0 14px", lineHeight: "40px", textDecoration: "none" }}
          >
            New Humanization
          </Link>
        </div>

        {feedback && (
          <div className={authStyles.alertSuccess} role="status">
            {feedback}
          </div>
        )}

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <label htmlFor="doc-search" style={{ fontSize: "14px", fontWeight: 600 }}>
              Saved Documents
            </label>
            <input
              id="doc-search"
              type="search"
              className={authStyles.input}
              style={{ maxWidth: "280px" }}
              placeholder="Search by title..."
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
            />
          </div>

          {docsQuery.isLoading ? (
            <div className={styles.skeleton} aria-busy="true" />
          ) : docsQuery.isError ? (
            <div className={authStyles.alertError} role="alert">
              Could not load documents.{" "}
              <button
                type="button"
                className={authStyles.secondaryButton}
                style={{ width: "auto", marginLeft: "8px" }}
                onClick={() => void docsQuery.refetch()}
              >
                Retry
              </button>
            </div>
          ) : docs.length === 0 ? (
            <p className={styles.subtitle}>
              No saved documents yet. Humanize text and click &ldquo;Save as Document&rdquo; to store it here.
            </p>
          ) : (
            <div className={billingStyles.tableWrap}>
              <table className={billingStyles.table}>
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Words</th>
                    <th>Settings</th>
                    <th>Updated</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {docs.map((doc) => (
                    <tr key={doc.id}>
                      <td style={{ fontWeight: 500 }}>{doc.title}</td>
                      <td>{doc.wordCount}</td>
                      <td>
                        {doc.tone} / {doc.style} / {doc.strength}
                      </td>
                      <td>{new Date(doc.updatedAt).toLocaleDateString()}</td>
                      <td>
                        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className={authStyles.secondaryButton}
                            style={{ width: "auto", padding: "0 10px", height: "30px" }}
                            onClick={() => {
                              setSelectedDoc(doc);
                              setRenameTitle(doc.title);
                            }}
                          >
                            View
                          </button>
                          <button
                            type="button"
                            className={authStyles.secondaryButton}
                            style={{ width: "auto", padding: "0 10px", height: "30px" }}
                            onClick={() => {
                              setDraftText(doc.originalText);
                              navigate("/humanizer");
                            }}
                          >
                            Reopen
                          </button>
                          <button
                            type="button"
                            className={authStyles.secondaryButton}
                            style={{
                              width: "auto",
                              padding: "0 10px",
                              height: "30px",
                              color: "var(--status-error)"
                            }}
                            onClick={() => setDeleteTarget(doc)}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {pagination && pagination.totalPages > 1 && (
            <div className={billingStyles.pagination}>
              <span className={styles.subtitle}>
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} documents)
              </span>
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  type="button"
                  className={authStyles.secondaryButton}
                  style={{ width: "auto", padding: "0 12px" }}
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className={authStyles.secondaryButton}
                  style={{ width: "auto", padding: "0 12px" }}
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>

        {selectedDoc && (
          <section className={styles.panel} aria-label="Selected document details">
            <div className={styles.panelHeader}>
              <h2 className={styles.panelTitle}>{selectedDoc.title}</h2>
              <button
                type="button"
                className={authStyles.secondaryButton}
                style={{ width: "auto", padding: "0 10px" }}
                onClick={() => setSelectedDoc(null)}
              >
                Close
              </button>
            </div>
            <form
              style={{ display: "flex", gap: "8px", marginBottom: "16px", flexWrap: "wrap" }}
              onSubmit={(e) => {
                e.preventDefault();
                if (renameTitle.trim()) {
                  updateMutation.mutate({ id: selectedDoc.id, title: renameTitle.trim() });
                }
              }}
            >
              <input
                aria-label="Rename document title"
                className={authStyles.input}
                style={{ maxWidth: "320px" }}
                value={renameTitle}
                onChange={(e) => setRenameTitle(e.target.value)}
              />
              <button
                type="submit"
                className={authStyles.secondaryButton}
                style={{ width: "auto", padding: "0 14px" }}
                disabled={updateMutation.isPending}
              >
                Rename
              </button>
            </form>
            <div className={styles.twoCol}>
              <div>
                <div className={styles.kpiLabel} style={{ marginBottom: "6px" }}>
                  Original Text
                </div>
                <textarea
                  readOnly
                  aria-label="Saved original text"
                  className={authStyles.input}
                  style={{ minHeight: "140px", padding: "10px", height: "auto" }}
                  value={selectedDoc.originalText}
                />
              </div>
              <div>
                <div className={styles.kpiLabel} style={{ marginBottom: "6px" }}>
                  Humanized Text
                </div>
                <textarea
                  readOnly
                  aria-label="Saved humanized text"
                  className={authStyles.input}
                  style={{ minHeight: "140px", padding: "10px", height: "auto" }}
                  value={selectedDoc.humanizedText}
                />
              </div>
            </div>
          </section>
        )}

        {deleteTarget && (
          <div className={styles.modalBackdrop} role="dialog" aria-modal="true" aria-labelledby="del-doc-title">
            <div className={styles.modalCard}>
              <h2 id="del-doc-title" className={styles.panelTitle} style={{ marginBottom: "8px" }}>
                Delete Document?
              </h2>
              <p className={styles.subtitle} style={{ marginBottom: "16px" }}>
                Are you sure you want to permanently delete &ldquo;{deleteTarget.title}&rdquo;? This action cannot be undone.
              </p>
              {deleteMutation.isError && (
                <div className={authStyles.alertError} role="alert" style={{ marginBottom: "12px" }}>
                  {deleteMutation.error instanceof ApiClientError
                    ? deleteMutation.error.message
                    : "Failed to delete document."}
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                <button
                  type="button"
                  className={authStyles.secondaryButton}
                  style={{ width: "auto", padding: "0 14px" }}
                  onClick={() => setDeleteTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.dangerBtn}
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(deleteTarget.id)}
                >
                  {deleteMutation.isPending ? "Deleting..." : "Confirm Delete"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
