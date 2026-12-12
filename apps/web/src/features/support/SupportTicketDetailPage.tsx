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
            <Link to="/support" className={styles.sectionLink}>
              &larr; Back to Support
            </Link>
            <h1 className={styles.title} style={{ marginTop: "6px" }}>
              {ticket ? `${ticket.ticketNumber} — ${ticket.subject}` : "Ticket Detail"}
            </h1>
            {ticket && (
              <p className={styles.subtitle}>
                Category: {ticket.category} · Status:{" "}
                <span className={styles.badge}>{ticket.status}</span>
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
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>Conversation</h2>
              </div>
              <div className={styles.list}>
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`${styles.messageCard} ${
                      m.senderRole === "admin" ? styles.messageCardAdmin : ""
                    }`}
                  >
                    <div className={styles.kpiMeta}>
                      <strong>{m.senderRole === "admin" ? "Support Team" : "You"}</strong> ·{" "}
                      {new Date(m.createdAt).toLocaleString()}
                    </div>
                    <div className={styles.messageBody}>{m.body}</div>
                  </div>
                ))}
              </div>
            </section>

            <section className={styles.panel}>
              {ticket.status === "closed" ? (
                <p className={styles.emptyState}>
                  This ticket is closed and cannot receive new replies. Please open a new ticket if
                  you need further assistance.
                </p>
              ) : (
                <form onSubmit={handleReply} className={styles.formStack} style={{ marginTop: 0 }}>
                  <label className={styles.fieldLabel}>
                    Reply
                    <textarea
                      className={`${styles.input} ${styles.fullInput}`}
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
