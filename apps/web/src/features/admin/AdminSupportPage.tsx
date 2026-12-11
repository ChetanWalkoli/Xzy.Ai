import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { SupportTicketCategory, SupportTicketStatus } from "@xzy/shared-types";
import { AdminLayout } from "../../components/AdminLayout";
import { supportApi } from "../support/support.api";
import styles from "../dashboard/DashboardPages.module.scss";

export function AdminSupportPage() {
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<"" | SupportTicketStatus>("");
  const [categoryFilter, setCategoryFilter] = useState<"" | SupportTicketCategory>("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");

  const ticketsQuery = useQuery({
    queryKey: ["admin", "support", "tickets", page, statusFilter, categoryFilter, search],
    queryFn: () =>
      supportApi.listAdminTickets({
        page,
        limit: 20,
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
        search: search || undefined
      })
  });

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput);
  }

  const tickets = ticketsQuery.data?.tickets ?? [];
  const pagination = ticketsQuery.data?.pagination ?? { page: 1, limit: 20, total: 0, totalPages: 1 };

  return (
    <AdminLayout title="Support Ticket Queue">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>Customer Support Queue</h1>
            <p className={styles.subtitle}>
              Triage user tickets, update statuses, and record public replies or internal notes.
            </p>
          </div>
          <form className={styles.toolbar} onSubmit={handleSearch}>
            <input
              type="search"
              className={styles.input}
              placeholder="Ticket # or subject..."
              aria-label="Search support tickets"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            <select
              aria-label="Filter ticket status"
              className={styles.input}
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value as "" | SupportTicketStatus);
              }}
            >
              <option value="">All statuses</option>
              <option value="open">Open</option>
              <option value="in_progress">In progress</option>
              <option value="waiting_for_user">Waiting for user</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
            <select
              aria-label="Filter ticket category"
              className={styles.input}
              value={categoryFilter}
              onChange={(e) => {
                setPage(1);
                setCategoryFilter(e.target.value as "" | SupportTicketCategory);
              }}
            >
              <option value="">All categories</option>
              <option value="account">Account</option>
              <option value="payment">Payment</option>
              <option value="subscription">Subscription</option>
              <option value="credits">Credits</option>
              <option value="humanizer">Humanizer</option>
              <option value="technical">Technical</option>
              <option value="other">Other</option>
            </select>
            <button type="submit" className={styles.secondaryButton}>
              Filter
            </button>
          </form>
        </div>

        <section className={styles.panel}>
          {ticketsQuery.isLoading ? (
            <div className={styles.skeleton} />
          ) : ticketsQuery.isError ? (
            <div className={styles.errorBanner} role="alert">
              <span>Could not load support queue.</span>
            </div>
          ) : tickets.length === 0 ? (
            <p className={styles.emptyState}>No tickets match the current filters.</p>
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Ticket</th>
                      <th>User</th>
                      <th>Category / Priority</th>
                      <th>Status</th>
                      <th>Updated</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tickets.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <strong>{t.ticketNumber}</strong>
                          <div className={styles.kpiMeta}>{t.subject}</div>
                        </td>
                        <td>{t.userEmail ?? t.userId}</td>
                        <td>
                          {t.category} · {t.priority}
                        </td>
                        <td>
                          <strong>{t.status}</strong>
                        </td>
                        <td>{new Date(t.updatedAt).toLocaleString()}</td>
                        <td>
                          <Link to={`/admin/support/${t.id}`} className={styles.secondaryButton}>
                            Open
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={styles.pagination}>
                <span>
                  Page {pagination.page} of {pagination.totalPages} ({pagination.total} tickets)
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
