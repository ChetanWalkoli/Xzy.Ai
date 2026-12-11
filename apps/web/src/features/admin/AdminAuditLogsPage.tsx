import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { AdminLayout } from "../../components/AdminLayout";
import { adminApi } from "./admin.api";
import styles from "../dashboard/DashboardPages.module.scss";

export function AdminAuditLogsPage() {
  const [page, setPage] = useState(1);
  const [actionInput, setActionInput] = useState("");
  const [action, setAction] = useState("");
  const [targetType, setTargetType] = useState("");

  const logsQuery = useQuery({
    queryKey: ["admin", "auditLogs", page, action, targetType],
    queryFn: () =>
      adminApi.listAuditLogs({
        page,
        limit: 20,
        action: action || undefined,
        targetType: targetType || undefined
      })
  });

  function handleFilter(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setAction(actionInput);
  }

  const logs = logsQuery.data?.logs ?? [];
  const pagination = logsQuery.data?.pagination ?? { page: 1, limit: 20, total: 0, totalPages: 1 };

  return (
    <AdminLayout title="Audit Logs">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>Immutable Audit Logs</h1>
            <p className={styles.subtitle}>
              Review administrative and security actions across users, plans, credits, and payments.
            </p>
          </div>
          <form className={styles.toolbar} onSubmit={handleFilter}>
            <input
              type="search"
              className={styles.input}
              placeholder="Action (e.g. user.suspended)..."
              aria-label="Filter by action"
              value={actionInput}
              onChange={(e) => setActionInput(e.target.value)}
            />
            <select
              aria-label="Filter by target type"
              className={styles.input}
              value={targetType}
              onChange={(e) => {
                setPage(1);
                setTargetType(e.target.value);
              }}
            >
              <option value="">All targets</option>
              <option value="User">User</option>
              <option value="Plan">Plan</option>
              <option value="CreditWallet">CreditWallet</option>
              <option value="Payment">Payment</option>
            </select>
            <button type="submit" className={styles.secondaryButton}>
              Filter
            </button>
          </form>
        </div>

        <section className={styles.panel}>
          {logsQuery.isLoading ? (
            <div className={styles.skeleton} />
          ) : logsQuery.isError ? (
            <div className={styles.errorBanner} role="alert">
              <span>Could not load audit logs.</span>
            </div>
          ) : logs.length === 0 ? (
            <p className={styles.emptyState}>No audit log entries match the current filters.</p>
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Timestamp</th>
                      <th>Actor</th>
                      <th>Action</th>
                      <th>Target</th>
                      <th>Reason</th>
                      <th>IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log) => (
                      <tr key={log.id}>
                        <td>{new Date(log.createdAt).toLocaleString()}</td>
                        <td>
                          <div>{log.actorEmail ?? log.actorId ?? "System"}</div>
                          <div className={styles.kpiMeta}>{log.actorRole}</div>
                        </td>
                        <td>
                          <strong>{log.action}</strong>
                        </td>
                        <td>
                          {log.targetType}: {log.targetId}
                        </td>
                        <td>{log.reason ?? "—"}</td>
                        <td>{log.ipAddress ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={styles.pagination}>
                <span>
                  Page {pagination.page} of {pagination.totalPages} ({pagination.total} entries)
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
