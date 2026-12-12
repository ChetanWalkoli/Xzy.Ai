import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SavedDocumentDto } from "@xzy/shared-types";
import { DashboardLayout } from "../../components/DashboardLayout";
import { Icon } from "../../components/ui/Icon";
import { ApiClientError } from "../../lib/api-client";
import { useHumanizerStore } from "../../stores/humanizer.store";
import { dashboardApi } from "./dashboard.api";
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
          <Link to="/humanizer" className={styles.primaryButton}>
            <Icon name="pen" size={16} />
            <span>New Humanization</span>
          </Link>
        </div>

        {feedback && (
          <div className={styles.successBanner} role="status">
            <span>{feedback}</span>
          </div>
        )}

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <label htmlFor="doc-search" className={styles.panelTitle}>
              Saved Documents
            </label>
            <input
              id="doc-search"
              type="search"
              className={styles.input}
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
            <div className={styles.errorBanner} role="alert">
              <span>Could not load documents.</span>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => void docsQuery.refetch()}
              >
                Retry
              </button>
            </div>
          ) : docs.length === 0 ? (
            <p className={styles.emptyState}>
              No saved documents yet. Humanize text and click &ldquo;Save as Document&rdquo; to
              store it here.
            </p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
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
                      <td className={styles.rowTitle}>{doc.title}</td>
                      <td className={styles.mono}>{doc.wordCount}</td>
                      <td>
                        <span className={styles.badge}>
                          {doc.tone} / {doc.style} / {doc.strength}
                        </span>
                      </td>
                      <td>{new Date(doc.updatedAt).toLocaleDateString()}</td>
                      <td>
                        <div className={styles.actionsRow}>
                          <button
                            type="button"
                            className={`${styles.secondaryButton} ${styles.compactButton}`}
                            onClick={() => {
                              setSelectedDoc(doc);
                              setRenameTitle(doc.title);
                            }}
                          >
                            View
                          </button>
                          <button
                            type="button"
                            className={`${styles.secondaryButton} ${styles.compactButton}`}
                            onClick={() => {
                              setDraftText(doc.originalText);
                              navigate("/humanizer");
                            }}
                          >
                            Reopen
                          </button>
                          <button
                            type="button"
                            className={`${styles.dangerOutlineButton} ${styles.compactButton}`}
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
            <div className={styles.pagination}>
              <span>
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} documents)
              </span>
              <div className={styles.actionsRow}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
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
                className={styles.secondaryButton}
                onClick={() => setSelectedDoc(null)}
              >
                Close
              </button>
            </div>
            <form
              className={styles.inlineForm}
              style={{ marginBottom: "16px" }}
              onSubmit={(e) => {
                e.preventDefault();
                if (renameTitle.trim()) {
                  updateMutation.mutate({ id: selectedDoc.id, title: renameTitle.trim() });
                }
              }}
            >
              <input
                aria-label="Rename document title"
                className={styles.input}
                value={renameTitle}
                onChange={(e) => setRenameTitle(e.target.value)}
              />
              <button
                type="submit"
                className={styles.secondaryButton}
                disabled={updateMutation.isPending}
              >
                Rename
              </button>
            </form>
            <div className={styles.twoCol}>
              <div className={styles.fieldLabel}>
                <span>Original Text</span>
                <textarea
                  readOnly
                  aria-label="Saved original text"
                  className={styles.readonlyArea}
                  value={selectedDoc.originalText}
                />
              </div>
              <div className={styles.fieldLabel}>
                <span>Humanized Text</span>
                <textarea
                  readOnly
                  aria-label="Saved humanized text"
                  className={styles.readonlyArea}
                  value={selectedDoc.humanizedText}
                />
              </div>
            </div>
          </section>
        )}

        {deleteTarget && (
          <div
            className={styles.modalBackdrop}
            role="dialog"
            aria-modal="true"
            aria-labelledby="del-doc-title"
          >
            <div className={styles.modalCard}>
              <h2 id="del-doc-title" className={styles.panelTitleDanger}>
                Delete Document?
              </h2>
              <p className={styles.subtitle}>
                Are you sure you want to permanently delete &ldquo;{deleteTarget.title}&rdquo;? This
                action cannot be undone.
              </p>
              {deleteMutation.isError && (
                <div className={styles.errorBanner} role="alert" style={{ marginTop: "12px" }}>
                  <span>
                    {deleteMutation.error instanceof ApiClientError
                      ? deleteMutation.error.message
                      : "Failed to delete document."}
                  </span>
                </div>
              )}
              <div className={styles.modalActions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setDeleteTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.dangerButton}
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
