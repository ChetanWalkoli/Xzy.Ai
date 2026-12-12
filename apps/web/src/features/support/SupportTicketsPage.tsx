import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupportTicketCategory, SupportTicketStatus } from "@xzy/shared-types";
import { DashboardLayout } from "../../components/DashboardLayout";
import { ApiClientError } from "../../lib/api-client";
import { supportApi } from "./support.api";
import styles from "../dashboard/DashboardPages.module.scss";

function ticketBadgeClass(status: SupportTicketStatus): string {
  if (status === "resolved") return `${styles.badge} ${styles.badgeSuccess}`;
  if (status === "closed") return styles.badge ?? "";
  if (status === "waiting_for_user") return `${styles.badge} ${styles.badgeWarning}`;
  return `${styles.badge} ${styles.badgeSuccess}`;
}

export function SupportTicketsPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<"" | SupportTicketStatus>("");
  const [category, setCategory] = useState<SupportTicketCategory>("technical");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [createdBanner, setCreatedBanner] = useState<string | null>(null);

  const ticketsQuery = useQuery({
    queryKey: ["support", "tickets", page, statusFilter],
    queryFn: () =>
      supportApi.listTickets({
        page,
        limit: 15,
        status: statusFilter || undefined
      })
  });

  const createMutation = useMutation({
    mutationFn: supportApi.createTicket,
    onSuccess: async (res) => {
      setSubject("");
      setMessage("");
      setCreatedBanner(`Ticket ${res.ticket.ticketNumber} created.`);
      await queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
    }
  });

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    setCreatedBanner(null);
    createMutation.mutate({
      category,
      subject: subject.trim(),
      message: message.trim()
    });
  }

  const tickets = ticketsQuery.data?.tickets ?? [];
  const pagination = ticketsQuery.data?.pagination ?? { page: 1, limit: 15, total: 0, totalPages: 1 };

  return (
    <DashboardLayout title="Help & Support">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>Customer Support</h1>
            <p className={styles.subtitle}>
              Create a text support ticket and track replies from our team.
            </p>
          </div>
          <select
            aria-label="Filter tickets by status"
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
        </div>

        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>New Support Ticket</h2>
          <form onSubmit={handleCreate} className={styles.formStack}>
            <div className={styles.twoCol}>
              <label className={styles.fieldLabel}>
                Category
                <select
                  className={`${styles.input} ${styles.fullInput}`}
                  value={category}
                  onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
                >
                  <option value="account">Account</option>
                  <option value="payment">Payment</option>
                  <option value="subscription">Subscription</option>
                  <option value="credits">Credits</option>
                  <option value="humanizer">Humanizer</option>
                  <option value="technical">Technical</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <label className={styles.fieldLabel}>
                Subject
                <input
                  className={`${styles.input} ${styles.fullInput}`}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Brief summary of your issue"
                  minLength={3}
                  required
                />
              </label>
            </div>
            <label className={styles.fieldLabel}>
              Message
              <textarea
                className={`${styles.input} ${styles.fullInput}`}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Describe the issue..."
                required
              />
            </label>
            {createMutation.isError && (
              <div className={styles.errorBanner} role="alert">
                {createMutation.error instanceof ApiClientError
                  ? createMutation.error.message
                  : "Could not submit ticket."}
              </div>
            )}
            {createdBanner && (
              <div className={styles.successBanner} role="status">
                <span>{createdBanner}</span>
              </div>
            )}
            <div>
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={createMutation.isPending}
              >
                {createMutation.isPending ? "Submitting..." : "Submit Ticket"}
              </button>
            </div>
          </form>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>My Tickets</h2>
          </div>
          {ticketsQuery.isLoading ? (
            <div className={styles.skeleton} />
          ) : ticketsQuery.isError ? (
            <div className={styles.errorBanner} role="alert">
              <span>Could not load support tickets.</span>
            </div>
          ) : tickets.length === 0 ? (
            <p className={styles.emptyState}>You have not created any support tickets yet.</p>
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Ticket</th>
                      <th>Category</th>
                      <th>Status</th>
                      <th>Updated</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tickets.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <div className={`${styles.rowTitle} ${styles.mono}`}>{t.ticketNumber}</div>
                          <div className={styles.kpiMeta}>{t.subject}</div>
                        </td>
                        <td>{t.category}</td>
                        <td>
                          <span className={ticketBadgeClass(t.status)}>{t.status}</span>
                        </td>
                        <td>{new Date(t.updatedAt).toLocaleString()}</td>
                        <td>
                          <Link
                            to={`/support/${t.id}`}
                            className={`${styles.secondaryButton} ${styles.compactButton}`}
                          >
                            View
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
    </DashboardLayout>
  );
}
