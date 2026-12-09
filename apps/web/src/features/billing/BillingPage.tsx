import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PaymentStatus } from "@xzy/shared-types";
import { ApiClientError } from "../../lib/api-client";
import { authApi } from "../auth/auth.api";
import { billingApi } from "./billing.api";
import { usePlanCheckout } from "./usePlanCheckout";
import authStyles from "../auth/AuthLayout.module.scss";
import styles from "./BillingPages.module.scss";

function formatAmount(amountInPaise: number, currency: string): string {
  const val = (amountInPaise / 100).toFixed(2);
  return currency === "INR" ? `₹${val}` : `${currency} ${val}`;
}

export function BillingPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<PaymentStatus | "">("");

  const meQuery = useQuery({ queryKey: ["auth", "me"], queryFn: authApi.me });
  const currentQuery = useQuery({ queryKey: ["billing", "plan"], queryFn: billingApi.getCurrentPlan });
  const plansQuery = useQuery({ queryKey: ["plans", "public"], queryFn: billingApi.listPlans });
  const paymentsQuery = useQuery({
    queryKey: ["payments", "history", page, statusFilter],
    queryFn: () =>
      billingApi.listPaymentHistory({
        page,
        limit: 10,
        status: statusFilter || undefined
      })
  });

  const checkout = usePlanCheckout(meQuery.data?.user);

  const activateFreeMutation = useMutation({
    mutationFn: billingApi.activateFreePlan,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["billing", "plan"] });
      await queryClient.invalidateQueries({ queryKey: ["credits"] });
    }
  });

  const activePlan = currentQuery.data?.activePlan;
  const plan = currentQuery.data?.plan;
  const paymentsConfigured = plansQuery.data?.paymentsConfigured ?? false;
  const emailVerified = meQuery.data?.user.emailVerified ?? false;

  return (
    <div className={authStyles.page}>
      <header className={authStyles.topbar}>
        <Link to="/security" className={authStyles.brand}>
          xzy.ai
        </Link>
        <nav className={authStyles.navLinks}>
          <Link to="/humanizer" className={authStyles.navLink}>
            Humanizer
          </Link>
          <Link to="/pricing" className={authStyles.navLink}>
            Pricing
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
        <div>
          <h1 className={styles.title}>Billing &amp; Plan</h1>
          <p className={styles.subtitle}>
            View your current plan assignment, upgrade options, and payment history.
          </p>
        </div>

        {checkout.message && (
          <div
            className={
              checkout.phase === "failed" ? authStyles.alertError : authStyles.alertSuccess
            }
            role={checkout.phase === "failed" ? "alert" : "status"}
          >
            {checkout.message}
          </div>
        )}

        <section className={styles.panel}>
          <h2 className={authStyles.title} style={{ fontSize: "18px" }}>
            Current Plan
          </h2>

          {currentQuery.isLoading ? (
            <p className={styles.subtitle}>Loading current plan...</p>
          ) : activePlan ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px", fontSize: "14px" }}>
              <div>
                <strong>{activePlan.planName}</strong>{" "}
                <span className={styles.planBadge}>{activePlan.status}</span>
              </div>
              <div className={styles.subtitle}>
                Activated: {new Date(activePlan.activatedAt).toLocaleString()} ·{" "}
                {activePlan.expiresAt
                  ? `Expires: ${new Date(activePlan.expiresAt).toLocaleString()}`
                  : "No expiration"}
              </div>
              {plan && (
                <div className={styles.subtitle}>
                  Word limit per job: {plan.wordLimit.toLocaleString()} · Plan allowance:{" "}
                  {plan.credits.toLocaleString()} credits
                </div>
              )}
            </div>
          ) : (
            <div>
              <p className={styles.subtitle} style={{ marginBottom: "12px" }}>
                You do not have an active plan yet.
              </p>
              {activateFreeMutation.isError && (
                <div className={authStyles.alertError} style={{ marginBottom: "12px" }}>
                  {activateFreeMutation.error instanceof ApiClientError
                    ? activateFreeMutation.error.message
                    : "Activation failed."}
                </div>
              )}
              <button
                type="button"
                className={authStyles.button}
                onClick={() => activateFreeMutation.mutate()}
                disabled={activateFreeMutation.isPending}
              >
                {activateFreeMutation.isPending ? "Activating..." : "Activate Free Plan"}
              </button>
            </div>
          )}
        </section>

        <section className={styles.panel}>
          <h2 className={authStyles.title} style={{ fontSize: "18px" }}>
            Available 30-Day Prepaid Upgrades
          </h2>
          <p className={styles.subtitle} style={{ marginBottom: "16px" }}>
            Prepaid plans grant 30-day access with no automatic recurring charges.
          </p>
          <div className={styles.planGrid}>
            {plansQuery.data?.plans
              .filter((p) => p.priceInPaise > 0)
              .map((p) => (
                <div key={p.id} className={styles.planCard}>
                  <div>
                    <strong>{p.name}</strong>
                    <div className={styles.price}>₹{(p.priceInPaise / 100).toFixed(0)}</div>
                    <p className={styles.subtitle}>
                      {p.credits.toLocaleString()} credits · {p.durationDays} days
                    </p>
                  </div>
                  {!paymentsConfigured ? (
                    <button type="button" className={authStyles.secondaryButton} disabled>
                      Payments unavailable
                    </button>
                  ) : !emailVerified ? (
                    <Link
                      to="/security"
                      className={authStyles.secondaryButton}
                      style={{ textAlign: "center", lineHeight: "34px", textDecoration: "none" }}
                    >
                      Verify email first
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className={authStyles.button}
                      disabled={checkout.isBusy}
                      onClick={() => void checkout.startCheckout(p)}
                    >
                      {checkout.activePlanId === p.id && checkout.isBusy
                        ? "Processing..."
                        : `Buy ${p.name}`}
                    </button>
                  )}
                </div>
              ))}
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.header} style={{ marginBottom: "16px" }}>
            <h2 className={authStyles.title} style={{ fontSize: "18px", margin: 0 }}>
              Payment History
            </h2>
            <select
              aria-label="Filter payments by status"
              className={authStyles.input}
              style={{ width: "200px" }}
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value as PaymentStatus | "");
              }}
            >
              <option value="">All statuses</option>
              <option value="CAPTURED">Captured</option>
              <option value="PENDING">Pending</option>
              <option value="AUTHORIZED">Authorized</option>
              <option value="FAILED">Failed</option>
              <option value="REFUNDED">Refunded</option>
              <option value="PARTIALLY_REFUNDED">Partially Refunded</option>
            </select>
          </div>

          {paymentsQuery.isLoading ? (
            <p className={styles.subtitle}>Loading payment history...</p>
          ) : paymentsQuery.isError ? (
            <div className={authStyles.alertError} role="alert">
              Failed to load payment history.
            </div>
          ) : paymentsQuery.data?.payments.length === 0 ? (
            <p className={styles.subtitle}>No payments recorded yet.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Plan</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Order ID</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {paymentsQuery.data?.payments.map((pay) => (
                    <tr key={pay.id}>
                      <td>{pay.planSnapshot.name}</td>
                      <td className={authStyles.mono}>
                        {formatAmount(pay.amountInPaise, pay.currency)}
                      </td>
                      <td>
                        <span className={styles.planBadge}>{pay.status}</span>
                      </td>
                      <td className={authStyles.mono}>{pay.razorpayOrderId}</td>
                      <td>{new Date(pay.createdAt).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className={styles.pagination}>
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
              disabled={(paymentsQuery.data?.payments.length ?? 0) < 10}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
