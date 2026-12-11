import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupportTicketPriority, SupportTicketStatus } from "@xzy/shared-types";
import { AdminLayout } from "../../components/AdminLayout";
import { ApiClientError } from "../../lib/api-client";
import { supportApi } from "../support/support.api";
import styles from "../dashboard/DashboardPages.module.scss";

export function AdminSupportDetailPage() {
  const { ticketId = "" } = useParams();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<SupportTicketStatus>("open");
  const [priority, setPriority] = useState<SupportTicketPriority>("normal");
  const [reason, setReason] = useState("");
  const [body, setBody] = useState("");
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ["admin", "support", "ticket", ticketId],
    queryFn: () => supportApi.getAdminTicketDetail(ticketId),
    enabled: Boolean(ticketId)
  });

  useEffect(() => {
    if (detailQuery.data?.ticket) {
      setStatus(detailQuery.data.ticket.status);
      setPriority(detailQuery.data.ticket.priority);
    }
  }, [detailQuery.data?.ticket]);

  const updateMutation = useMutation({
    mutationFn: () =>
      supportApi.updateAdminTicket(ticketId, {
        status,
        priority,
        ...(reason.trim() ? { reason: reason.trim() } : {})
      }),
    onSuccess: async (updated) => {
      setReason("");
      setFeedback(`Ticket updated (status: ${updated.status}).`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "support", "ticket", ticketId] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "support", "tickets"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "auditLogs"] })
      ]);
    }
  });

  const messageMutation = useMutation({
    mutationFn: () =>
      supportApi.addAdminMessage(ticketId, {
        body: body.trim(),
        isInternalNote
      }),
    onSuccess: async () => {
      setBody("");
      setFeedback(isInternalNote ? "Internal note saved." : "Public reply sent to user.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "support", "ticket", ticketId] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "support", "tickets"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "auditLogs"] })
      ]);
    }
  });

  const ticket = detailQuery.data?.ticket;
  const messages = detailQuery.data?.messages ?? [];
  const reopeningClosed = ticket?.status === "closed" && status !== "closed";

  function handleUpdate(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    updateMutation.mutate();
  }

  function handleSendMessage(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setFeedback(null);
    messageMutation.mutate();
  }

  return (
    <AdminLayout title="Admin Support Ticket">
      <div className={styles.stack}>
        <div>
          <Link to="/admin/support" className={styles.kpiMeta}>
            &larr; Back to Support Queue
          </Link>
          <h1 className={styles.title}>
            {ticket ? `${ticket.ticketNumber} — ${ticket.subject}` : "Ticket Detail"}
          </h1>
          {ticket && (
            <p className={styles.subtitle}>
              User: {ticket.userEmail ?? ticket.userId} · Category: {ticket.category} · Current
              status: <strong>{ticket.status}</strong>
            </p>
          )}
        </div>

        {feedback && (
          <div
            role="status"
            style={{
              padding: "10px 14px",
              borderRadius: "6px",
              background: "var(--status-success-bg)",
              color: "var(--status-success-text)",
              fontSize: "13px"
            }}
          >
            {feedback}
          </div>
        )}

        {detailQuery.isLoading ? (
          <div className={styles.skeleton} />
        ) : detailQuery.isError || !ticket ? (
          <div className={styles.errorBanner} role="alert">
            <span>Could not load support ticket.</span>
          </div>
        ) : (
          <>
            <section className={styles.panel}>
              <h2 className={styles.panelTitle}>Ticket Status &amp; Priority</h2>
              <form
                onSubmit={handleUpdate}
                style={{
                  display: "flex",
                  gap: "10px",
                  flexWrap: "wrap",
                  alignItems: "flex-end",
                  marginTop: "12px"
                }}
              >
                <label style={{ fontSize: "13px" }}>
                  Status
                  <select
                    aria-label="Ticket status"
                    className={styles.input}
                    style={{ display: "block", marginTop: "4px" }}
                    value={status}
                    onChange={(e) => setStatus(e.target.value as SupportTicketStatus)}
                  >
                    <option value="open">open</option>
                    <option value="in_progress">in_progress</option>
                    <option value="waiting_for_user">waiting_for_user</option>
                    <option value="resolved">resolved</option>
                    <option value="closed">closed</option>
                  </select>
                </label>
                <label style={{ fontSize: "13px" }}>
                  Priority
                  <select
                    aria-label="Ticket priority"
                    className={styles.input}
                    style={{ display: "block", marginTop: "4px" }}
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as SupportTicketPriority)}
                  >
                    <option value="low">low</option>
                    <option value="normal">normal</option>
                    <option value="high">high</option>
                  </select>
                </label>
                <label style={{ fontSize: "13px", flex: 1, minWidth: "200px" }}>
                  Audit reason {reopeningClosed ? "(required to reopen closed ticket)" : "(optional)"}
                  <input
                    className={styles.input}
                    style={{ display: "block", width: "100%", marginTop: "4px", boxSizing: "border-box" }}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason for status change..."
                    required={reopeningClosed}
                  />
                </label>
                <button
                  type="submit"
                  className={styles.secondaryButton}
                  disabled={updateMutation.isPending || (reopeningClosed && reason.trim().length < 3)}
                >
                  {updateMutation.isPending ? "Updating..." : "Update Ticket"}
                </button>
              </form>
              {updateMutation.isError && (
                <div className={styles.errorBanner} role="alert" style={{ marginTop: "10px" }}>
                  {updateMutation.error instanceof ApiClientError
                    ? updateMutation.error.message
                    : "Could not update ticket."}
                </div>
              )}
            </section>

            <section className={styles.panel}>
              <h2 className={styles.panelTitle}>Conversation &amp; Internal Notes</h2>
              <div className={styles.stack} style={{ gap: "12px", marginTop: "12px" }}>
                {messages.map((m) => (
                  <div
                    key={m.id}
                    style={{
                      padding: "12px 14px",
                      borderRadius: "8px",
                      border: `1px solid ${m.isInternalNote ? "var(--status-error-text)" : "var(--border-default)"}`,
                      background: m.isInternalNote
                        ? "var(--status-error-bg)"
                        : m.senderRole === "admin"
                          ? "var(--bg-subtle)"
                          : "var(--bg-surface)"
                    }}
                  >
                    <div className={styles.kpiMeta} style={{ marginBottom: "6px" }}>
                      <strong>
                        {m.isInternalNote
                          ? "INTERNAL NOTE (Admin only)"
                          : m.senderRole === "admin"
                            ? "Admin Reply"
                            : "Customer"}
                      </strong>{" "}
                      · {new Date(m.createdAt).toLocaleString()}
                    </div>
                    <div style={{ whiteSpace: "pre-wrap", fontSize: "14px" }}>{m.body}</div>
                  </div>
                ))}
              </div>
            </section>

            <section className={styles.panel}>
              <h2 className={styles.panelTitle}>Add Reply or Internal Note</h2>
              <form onSubmit={handleSendMessage} className={styles.stack} style={{ gap: "10px", marginTop: "12px" }}>
                <label style={{ fontSize: "13px", display: "flex", gap: "8px", alignItems: "center" }}>
                  <input
                    type="checkbox"
                    checked={isInternalNote}
                    onChange={(e) => setIsInternalNote(e.target.checked)}
                  />
                  Internal note only (hidden from customer)
                </label>
                <textarea
                  aria-label="Admin message body"
                  className={styles.input}
                  style={{ width: "100%", minHeight: "90px", boxSizing: "border-box" }}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={isInternalNote ? "Write an internal note..." : "Write a public reply..."}
                  required
                />
                {messageMutation.isError && (
                  <div className={styles.errorBanner} role="alert">
                    {messageMutation.error instanceof ApiClientError
                      ? messageMutation.error.message
                      : "Could not send message."}
                  </div>
                )}
                <div>
                  <button
                    type="submit"
                    className={styles.primaryButton}
                    disabled={messageMutation.isPending}
                  >
                    {messageMutation.isPending
                      ? "Sending..."
                      : isInternalNote
                        ? "Save Internal Note"
                        : "Send Public Reply"}
                  </button>
                </div>
              </form>
            </section>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
