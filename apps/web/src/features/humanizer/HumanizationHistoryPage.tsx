import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { HumanizationJobStatus } from "@xzy/shared-types";
import { useHumanizerStore } from "../../stores/humanizer.store";
import { humanizerApi } from "./humanizer.api";
import authStyles from "../auth/AuthLayout.module.scss";
import billingStyles from "../billing/BillingPages.module.scss";
import styles from "./HumanizerPages.module.scss";

export function HumanizationHistoryPage() {
  const navigate = useNavigate();
  const { setActiveJobId, setDraftText } = useHumanizerStore();

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<HumanizationJobStatus | "">("");
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

  const historyQuery = useQuery({
    queryKey: ["humanizer", "history", page, statusFilter],
    queryFn: () =>
      humanizerApi.listHistory({
        page,
        limit: 10,
        status: statusFilter || undefined
      })
  });

  const detailResultQuery = useQuery({
    queryKey: ["humanizer", "result", selectedJobId],
    queryFn: () => humanizerApi.getResult(selectedJobId!),
    enabled: Boolean(selectedJobId)
  });

  return (
    <div className={authStyles.page}>
      <header className={authStyles.topbar}>
        <Link to="/humanizer" className={authStyles.brand}>
          xzy.ai
        </Link>
        <nav className={authStyles.navLinks}>
          <Link to="/humanizer" className={authStyles.navLink}>
            Humanizer
          </Link>
          <Link to="/humanizer/history" className={authStyles.navLink}>
            History
          </Link>
          <Link to="/credits" className={authStyles.navLink}>
            Credits
          </Link>
          <Link to="/billing" className={authStyles.navLink}>
            Billing
          </Link>
          <Link to="/security" className={authStyles.navLink}>
            Security
          </Link>
        </nav>
      </header>

      <main className={styles.container}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={authStyles.title} style={{ margin: 0 }}>
              Humanization History
            </h1>
            <p className={authStyles.subtitle} style={{ margin: "4px 0 0" }}>
              Review past humanization jobs and retrieve completed outputs.
            </p>
          </div>
          <select
            aria-label="Filter history by status"
            className={authStyles.input}
            style={{ width: "200px" }}
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value as HumanizationJobStatus | "");
            }}
          >
            <option value="">All statuses</option>
            <option value="COMPLETED">Completed</option>
            <option value="PROCESSING">Processing</option>
            <option value="QUEUED">Queued</option>
            <option value="FAILED">Failed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </div>

        <section className={styles.panel}>
          {historyQuery.isLoading ? (
            <p className={authStyles.subtitle}>Loading humanization history...</p>
          ) : historyQuery.isError ? (
            <div className={authStyles.alertError} role="alert">
              Failed to load history.
            </div>
          ) : historyQuery.data?.items.length === 0 ? (
            <div className={styles.emptyOutput}>
              No humanization jobs yet. <Link to="/humanizer">Open the Humanizer</Link>.
            </div>
          ) : (
            <div className={billingStyles.tableWrap}>
              <table className={billingStyles.table}>
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Input Preview</th>
                    <th>Output Preview</th>
                    <th>Words</th>
                    <th>Credits</th>
                    <th>Date</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {historyQuery.data?.items.map((item) => (
                    <tr key={item.jobId}>
                      <td>
                        <span className={styles.statusBadge}>{item.status}</span>
                      </td>
                      <td>{item.originalPreview}</td>
                      <td>{item.outputPreview ?? "—"}</td>
                      <td className={authStyles.mono}>{item.inputWordCount}</td>
                      <td className={authStyles.mono}>{item.creditsRequired}</td>
                      <td>{new Date(item.createdAt).toLocaleString()}</td>
                      <td>
                        {item.status === "COMPLETED" ? (
                          <button
                            type="button"
                            className={authStyles.secondaryButton}
                            onClick={() => setSelectedJobId(item.jobId)}
                          >
                            View Result
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className={billingStyles.pagination}>
            <button
              type="button"
              className={authStyles.secondaryButton}
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span>Page {page}</span>
            <button
              type="button"
              className={authStyles.secondaryButton}
              disabled={(historyQuery.data?.items.length ?? 0) < 10}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        </section>

        {selectedJobId && detailResultQuery.data && (
          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h2 className={styles.panelTitle}>
                Result: <span className={authStyles.mono}>{selectedJobId}</span>
              </h2>
              <div className={styles.actionsRow}>
                <button
                  type="button"
                  className={authStyles.button}
                  onClick={() => {
                    setDraftText(detailResultQuery.data.result.originalText);
                    setActiveJobId(selectedJobId);
                    navigate("/humanizer");
                  }}
                >
                  Open in Editor
                </button>
                <button
                  type="button"
                  className={authStyles.secondaryButton}
                  onClick={() => setSelectedJobId(null)}
                >
                  Close
                </button>
              </div>
            </div>
            <div className={styles.compareBox}>
              <div>
                <strong>Original</strong>
                <p>{detailResultQuery.data.result.originalText}</p>
              </div>
              <div>
                <strong>Humanized</strong>
                <p>{detailResultQuery.data.result.humanizedText}</p>
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
