import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import type { HumanizationJobStatus } from "@xzy/shared-types";
import { AdminLayout } from "../../components/AdminLayout";
import { adminApi } from "./admin.api";
import styles from "../dashboard/DashboardPages.module.scss";

export function AdminJobsPage() {
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<"" | HumanizationJobStatus>("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");

  const jobsQuery = useQuery({
    queryKey: ["admin", "jobs", page, statusFilter, search],
    queryFn: () =>
      adminApi.listJobs({
        page,
        limit: 20,
        status: statusFilter || undefined,
        search: search || undefined
      })
  });

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput);
  }

  const jobs = jobsQuery.data?.jobs ?? [];
  const pagination = jobsQuery.data?.pagination ?? { page: 1, limit: 20, total: 0, totalPages: 1 };

  return (
    <AdminLayout title="AI Humanization Jobs">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>AI Job Monitoring</h1>
            <p className={styles.subtitle}>
              Inspect job status, provider/model usage, token counts, latency, and error codes.
            </p>
          </div>
          <form className={styles.toolbar} onSubmit={handleSearch}>
            <input
              type="search"
              className={styles.input}
              placeholder="Job ID or error code..."
              aria-label="Search jobs"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            <select
              aria-label="Filter job status"
              className={styles.input}
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value as "" | HumanizationJobStatus);
              }}
            >
              <option value="">All statuses</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="FAILED">FAILED</option>
              <option value="PROCESSING">PROCESSING</option>
              <option value="QUEUED">QUEUED</option>
              <option value="PENDING">PENDING</option>
              <option value="CANCELLED">CANCELLED</option>
            </select>
            <button type="submit" className={styles.secondaryButton}>
              Filter
            </button>
          </form>
        </div>

        <section className={styles.panel}>
          {jobsQuery.isLoading ? (
            <div className={styles.skeleton} />
          ) : jobsQuery.isError ? (
            <div className={styles.errorBanner} role="alert">
              <span>Could not load AI jobs.</span>
            </div>
          ) : jobs.length === 0 ? (
            <p className={styles.emptyState}>No jobs match the current filters.</p>
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Job / User</th>
                      <th>Status</th>
                      <th>Words / Credits</th>
                      <th>Provider / Model</th>
                      <th>Tokens (In / Out)</th>
                      <th>Latency</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.map((j) => (
                      <tr key={j.jobId}>
                        <td>
                          <div>{j.jobId}</div>
                          <div className={styles.kpiMeta}>{j.userEmail ?? j.userId}</div>
                        </td>
                        <td>
                          <strong>{j.status}</strong>
                          {j.errorCode && <div className={styles.kpiMeta}>{j.errorCode}</div>}
                        </td>
                        <td>
                          {j.inputWordCount}w / {j.creditsRequired} cr
                        </td>
                        <td>
                          {j.provider ?? "—"} / {j.model ?? "—"}
                        </td>
                        <td>
                          {j.inputTokens !== null && j.outputTokens !== null
                            ? `${j.inputTokens} / ${j.outputTokens}`
                            : "—"}
                        </td>
                        <td>
                          {j.processingDurationMs !== null ? `${j.processingDurationMs} ms` : "—"}
                        </td>
                        <td>{new Date(j.createdAt).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={styles.pagination}>
                <span>
                  Page {pagination.page} of {pagination.totalPages} ({pagination.total} jobs)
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
            </>
          )}
        </section>
      </div>
    </AdminLayout>
  );
}
