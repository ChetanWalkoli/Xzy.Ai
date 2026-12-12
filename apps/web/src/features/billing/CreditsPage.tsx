import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CreditTransactionType } from "@xzy/shared-types";
import { DashboardLayout } from "../../components/DashboardLayout";
import { billingApi } from "./billing.api";
import authStyles from "../auth/AuthLayout.module.scss";
import styles from "./BillingPages.module.scss";

export function CreditsPage() {
  const [page, setPage] = useState(1);
  const [typeFilter, setTypeFilter] = useState<CreditTransactionType | "">("");

  const summaryQuery = useQuery({
    queryKey: ["credits", "summary"],
    queryFn: billingApi.getSummary
  });

  const historyQuery = useQuery({
    queryKey: ["credits", "history", page, typeFilter],
    queryFn: () =>
      billingApi.getHistory({
        page,
        limit: 10,
        type: typeFilter || undefined
      })
  });

  const wallet = summaryQuery.data?.wallet;

  return (
    <DashboardLayout title="Credits & Usage">
      <div className={styles.inShellContainer}>
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Credit Wallet &amp; Ledger</h1>
            <p className={styles.subtitle}>
              1 credit = up to 100 input words. Expiring plan credits are used earliest-expiry-first
              before promo credits.
            </p>
          </div>
        </div>

        {summaryQuery.isLoading && <p className={styles.subtitle}>Loading wallet...</p>}
        {summaryQuery.isError && (
          <div className={authStyles.alertError} role="alert">
            Failed to load credit wallet.
          </div>
        )}

        {wallet && (
          <section className={styles.kpiGrid} aria-label="Wallet balances">
            <div className={styles.kpiCard}>
              <div className={styles.kpiLabel}>Available Credits</div>
              <div className={styles.kpiValue}>{wallet.availableCredits.toLocaleString()}</div>
            </div>
            <div className={styles.kpiCard}>
              <div className={styles.kpiLabel}>Reserved Credits</div>
              <div className={styles.kpiValue}>{wallet.reservedCredits.toLocaleString()}</div>
            </div>
            <div className={styles.kpiCard}>
              <div className={styles.kpiLabel}>Lifetime Earned</div>
              <div className={styles.kpiValue}>{wallet.lifetimeEarned.toLocaleString()}</div>
            </div>
            <div className={styles.kpiCard}>
              <div className={styles.kpiLabel}>Lifetime Consumed</div>
              <div className={styles.kpiValue}>{wallet.lifetimeConsumed.toLocaleString()}</div>
            </div>
          </section>
        )}

        {wallet && (
          <section className={styles.panel}>
            <h2 className={authStyles.sectionTitle}>Credit Breakdown &amp; Expiration</h2>
            <p className={styles.subtitle} style={{ marginTop: "6px" }}>
              Plan credits: <strong className={authStyles.mono}>{wallet.planCredits}</strong>{" "}
              {wallet.planCreditsExpiresAt
                ? `(expires ${new Date(wallet.planCreditsExpiresAt).toLocaleDateString()})`
                : "(no fixed expiration)"}
              {" · "}Promotional credits:{" "}
              <strong className={authStyles.mono}>{wallet.promoCredits}</strong>
            </p>
          </section>
        )}

        <section className={styles.panel}>
          <div className={authStyles.panelHeader}>
            <h2 className={authStyles.sectionTitle}>Credit History</h2>
            <select
              aria-label="Filter transactions by type"
              className={authStyles.input}
              value={typeFilter}
              onChange={(e) => {
                setPage(1);
                setTypeFilter(e.target.value as CreditTransactionType | "");
              }}
            >
              <option value="">All transaction types</option>
              <option value="PLAN_GRANT">Plan Grant</option>
              <option value="PROMOTIONAL_GRANT">Promotional Grant</option>
              <option value="RESERVATION">Reservation</option>
              <option value="CONSUMPTION">Consumption</option>
              <option value="REFUND">Refund</option>
              <option value="EXPIRATION">Expiration</option>
              <option value="ADMIN_ADJUSTMENT">Admin Adjustment</option>
            </select>
          </div>

          {historyQuery.isLoading ? (
            <p className={styles.subtitle}>Loading credit history...</p>
          ) : historyQuery.data?.entries.length === 0 ? (
            <p className={styles.subtitle}>No credit transactions recorded yet.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Amount</th>
                    <th>Balance After</th>
                    <th>Description</th>
                    <th>Reference</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {historyQuery.data?.entries.map((entry) => (
                    <tr key={entry.id}>
                      <td>
                        <span className={styles.planBadge}>{entry.type}</span>
                      </td>
                      <td className={entry.amount >= 0 ? styles.positive : styles.negative}>
                        {entry.amount > 0 ? `+${entry.amount}` : entry.amount}
                      </td>
                      <td className={authStyles.mono}>{entry.balanceAfter}</td>
                      <td>{entry.description}</td>
                      <td className={authStyles.mono}>
                        {entry.referenceType}:{entry.referenceId.slice(-6)}
                      </td>
                      <td>{new Date(entry.createdAt).toLocaleString()}</td>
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
              disabled={(historyQuery.data?.entries.length ?? 0) < 10}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        </section>
      </div>
    </DashboardLayout>
  );
}
