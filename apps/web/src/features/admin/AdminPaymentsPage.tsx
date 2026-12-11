import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PaymentStatus } from "@xzy/shared-types";
import { AdminLayout } from "../../components/AdminLayout";
import { adminApi } from "./admin.api";
import styles from "../dashboard/DashboardPages.module.scss";

export function AdminPaymentsPage() {
  const [payPage, setPayPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | PaymentStatus>("");
  const [webhookPage, setWebhookPage] = useState(1);

  const paymentsQuery = useQuery({
    queryKey: ["admin", "payments", payPage, search, statusFilter],
    queryFn: () =>
      adminApi.listPayments({
        page: payPage,
        limit: 15,
        search: search || undefined,
        status: statusFilter || undefined
      })
  });

  const webhooksQuery = useQuery({
    queryKey: ["admin", "webhooks", webhookPage],
    queryFn: () => adminApi.listWebhookEvents({ page: webhookPage, limit: 15 })
  });

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setPayPage(1);
    setSearch(searchInput);
  }

  const payments = paymentsQuery.data?.payments ?? [];
  const payPagination = paymentsQuery.data?.pagination ?? {
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1
  };
  const events = webhooksQuery.data?.events ?? [];
  const whPagination = webhooksQuery.data?.pagination ?? {
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1
  };

  return (
    <AdminLayout title="Payments & Webhook Monitoring">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>Payments &amp; Webhooks</h1>
            <p className={styles.subtitle}>
              Monitor Razorpay orders, capture/fulfillment states, refunds, and webhook deliveries.
            </p>
          </div>
          <form className={styles.toolbar} onSubmit={handleSearch}>
            <input
              type="search"
              className={styles.input}
              placeholder="Order ID or Payment ID..."
              aria-label="Search payments"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            <select
              aria-label="Filter payment status"
              className={styles.input}
              value={statusFilter}
              onChange={(e) => {
                setPayPage(1);
                setStatusFilter(e.target.value as "" | PaymentStatus);
              }}
            >
              <option value="">All statuses</option>
              <option value="CAPTURED">CAPTURED</option>
              <option value="AUTHORIZED">AUTHORIZED</option>
              <option value="ORDER_CREATED">ORDER_CREATED</option>
              <option value="FAILED">FAILED</option>
              <option value="REFUNDED">REFUNDED</option>
              <option value="PARTIALLY_REFUNDED">PARTIALLY_REFUNDED</option>
            </select>
            <button type="submit" className={styles.secondaryButton}>
              Filter
            </button>
          </form>
        </div>

        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Payments</h2>
          {paymentsQuery.isLoading ? (
            <div className={styles.skeleton} />
          ) : paymentsQuery.isError ? (
            <div className={styles.errorBanner} role="alert">
              <span>Could not load payments.</span>
            </div>
          ) : payments.length === 0 ? (
            <p className={styles.emptyState}>No payments match the current filters.</p>
          ) : (
            <>
              <div className={styles.tableWrap} style={{ marginTop: "12px" }}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Order / Payment ID</th>
                      <th>Plan</th>
                      <th>Amount</th>
                      <th>Payment Status</th>
                      <th>Fulfillment</th>
                      <th>Refunded</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div>{p.razorpayOrderId}</div>
                          <div className={styles.kpiMeta}>{p.razorpayPaymentId ?? p.internalOrderId}</div>
                        </td>
                        <td>{p.planSnapshot.name}</td>
                        <td>
                          {p.currency} {(p.amountInPaise / 100).toFixed(2)}
                        </td>
                        <td>
                          <strong>{p.status}</strong>
                        </td>
                        <td>{p.fulfillmentStatus}</td>
                        <td>
                          {p.refundedAmountInPaise > 0
                            ? `${p.currency} ${(p.refundedAmountInPaise / 100).toFixed(2)}`
                            : "—"}
                        </td>
                        <td>{new Date(p.createdAt).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={styles.pagination}>
                <span>
                  Page {payPagination.page} of {payPagination.totalPages} ({payPagination.total} total)
                </span>
                <div className={styles.actionsRow}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={payPage <= 1}
                    onClick={() => setPayPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={payPage >= payPagination.totalPages}
                    onClick={() => setPayPage((p) => p + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </section>

        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Razorpay Webhook Events</h2>
          {webhooksQuery.isLoading ? (
            <div className={styles.skeleton} />
          ) : webhooksQuery.isError ? (
            <div className={styles.errorBanner} role="alert">
              <span>Could not load webhook events.</span>
            </div>
          ) : events.length === 0 ? (
            <p className={styles.emptyState}>No webhook events recorded yet.</p>
          ) : (
            <>
              <div className={styles.tableWrap} style={{ marginTop: "12px" }}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Event ID</th>
                      <th>Type</th>
                      <th>Order / Payment</th>
                      <th>Status</th>
                      <th>Failure Reason</th>
                      <th>Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((ev) => (
                      <tr key={ev.id}>
                        <td>{ev.razorpayEventId}</td>
                        <td>{ev.eventType}</td>
                        <td>
                          {ev.relatedOrderId ?? "—"} / {ev.relatedPaymentId ?? "—"}
                        </td>
                        <td>
                          <strong>{ev.processingStatus}</strong>
                        </td>
                        <td>{ev.failureReason ?? "—"}</td>
                        <td>{new Date(ev.receivedAt).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={styles.pagination}>
                <span>
                  Page {whPagination.page} of {whPagination.totalPages} ({whPagination.total} events)
                </span>
                <div className={styles.actionsRow}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={webhookPage <= 1}
                    onClick={() => setWebhookPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={webhookPage >= whPagination.totalPages}
                    onClick={() => setWebhookPage((p) => p + 1)}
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
