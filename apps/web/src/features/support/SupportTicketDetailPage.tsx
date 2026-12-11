import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DashboardLayout } from "../../components/DashboardLayout";
import { ApiClientError } from "../../lib/api-client";
import { supportApi } from "./support.api";
import styles from "../dashboard/DashboardPages.module.scss";

export function SupportTicketDetailPage() {
  const { ticketId = "" } = useParams();
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");

  const detailQuery = useQuery({
    queryKey: ["support", "ticket", ticketId],
    queryFn: () => supportApi.getTicketDetail(ticketId),
    enabled: Boolean(ticketId)
  });

  const replyMutation = useMutation({
    mutationFn: (msg: string) => supportApi.addUserMessage(ticketId, { body: msg }),
    onSuccess: async () => {
      setBody("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] }),
        queryClient.invalidateQueries({ queryKey: ["support", "tickets"] })
      ]);
    }
  });

  function handleReply(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    replyMutation.mutate(body.trim());
  }

  const ticket = detailQuery.data?.ticket;
  const messages = detailQuery.data?.messages ?? [];

  return (
    <DashboardLayout title="Support Ticket">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <Link to="/support" className={styles.kpiMeta}>
              &larr; Back to Support
            </Link>
            <h1 className={styles.title}>
              {ticket ? `${ticket.ticketNumber} — ${ticket.subject}` : "Ticket Detail"}
            </h1>
            {ticket && (
              <p className={styles.subtitle}>
                Category: {ticket.category} · Status: <strong>{ticket.status}</strong>
              </p>
            )}
          </div>
        </div>

        {detailQuery.isLoading ? (
          <div className={styles.skeleton} />
        ) : detailQuery.isError || !ticket ? (
          <div className={styles.errorBanner} role="alert">
            <span>Could not load support ticket.</span>
          </div>
        ) : (
          <>
            <section className={styles.panel}>
              <h2 className={styles.panelTitle}>Conversation</h2>
              <div className={styles.stack} style={{ gap: "12px", marginTop: "12px" }}>
                {messages.map((m) => (
                  <div
                    key={m.id}
                    style={{
                      padding: "12px 14px",
                      borderRadius: "8px",
                      border: "1px solid var(--border-default)",
                      background:
                        m.senderRole === "admin" ? "var(--bg-subtle)" : "var(--bg-surface)"
                    }}
                  >
                    <div className={styles.kpiMeta} style={{ marginBottom: "6px" }}>
                      <strong>{m.senderRole === "admin" ? "Support Team" : "You"}</strong> ·{" "}
                      {new Date(m.createdAt).toLocaleString()}
                    </div>
                    <div style={{ whiteSpace: "pre-wrap", fontSize: "14px" }}>{m.body}</div>
                  </div>
                ))}
              </div>
            </section>

            <section className={styles.panel}>
              {ticket.status === "closed" ? (
                <p className={styles.subtitle}>
                  This ticket is closed and cannot receive new replies. Please open a new ticket if
                  you need further assistance.
                </p>
              ) : (
                <form onSubmit={handleReply} className={styles.stack} style={{ gap: "10px" }}>
                  <label style={{ fontSize: "13px" }}>
                    Reply
                    <textarea
                      className={styles.input}
                      style={{
                        width: "100%",
                        minHeight: "90px",
                        marginTop: "6px",
                        boxSizing: "border-box"
                      }}
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      placeholder="Write your reply..."
                      required
                    />
                  </label>
                  {replyMutation.isError && (
                    <div className={styles.errorBanner} role="alert">
                      {replyMutation.error instanceof ApiClientError
                        ? replyMutation.error.message
                        : "Could not send reply."}
                    </div>
                  )}
                  <div>
                    <button
                      type="submit"
                      className={styles.primaryButton}
                      disabled={replyMutation.isPending}
                    >
                      {replyMutation.isPending ? "Sending..." : "Send Reply"}
                    </button>
                  </div>
                </form>
              )}
            </section>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
