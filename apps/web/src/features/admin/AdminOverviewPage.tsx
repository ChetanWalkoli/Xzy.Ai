import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AdminLayout } from "../../components/AdminLayout";
import { adminApi } from "./admin.api";
import { AdminAnalyticsChart } from "./AdminAnalyticsChart";
import styles from "../dashboard/DashboardPages.module.scss";

function formatMinorCurrency(amountInMinor: number, currency: string): string {
  const major = amountInMinor / 100;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency
    }).format(major);
  } catch {
    return `${currency} ${major.toFixed(2)}`;
  }
}

export function AdminOverviewPage() {
  const [granularity, setGranularity] = useState<"day" | "week" | "month">("day");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const overviewQuery = useQuery({
    queryKey: ["admin", "overview"],
    queryFn: adminApi.getOverview
  });

  const analyticsQuery = useQuery({
    queryKey: ["admin", "analytics", granularity, from, to],
    queryFn: () =>
      adminApi.getAnalytics({
        granularity,
        from: from || undefined,
        to: to || undefined
      })
  });

  const ov = overviewQuery.data;

  return (
    <AdminLayout title="Platform Overview & Analytics">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>Platform Overview</h1>
            <p className={styles.subtitle}>
              Database-backed operational, financial, and AI usage metrics.
            </p>
          </div>
        </div>

        {overviewQuery.isLoading ? (
          <div className={styles.kpiGrid}>
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
          </div>
        ) : overviewQuery.isError ? (
          <div className={styles.errorBanner} role="alert">
            <span>Could not load admin overview.</span>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => void overviewQuery.refetch()}
            >
              Retry
            </button>
          </div>
        ) : ov ? (
          <>
            <section className={styles.kpiGrid} aria-label="Platform KPIs">
              <div className={`${styles.kpiCard} ${styles.kpiCardAccent}`}>
                <div className={styles.kpiLabel}>Users</div>
                <div className={styles.kpiValue}>{ov.users.total.toLocaleString()}</div>
                <div className={styles.kpiMeta}>
                  {ov.users.active} active · {ov.users.suspended} suspended · {ov.users.verified}{" "}
                  verified
                </div>
              </div>

              <div className={styles.kpiCard}>
                <div className={styles.kpiLabel}>Active Plans</div>
                <div className={styles.kpiValue}>{ov.plans.activeUserPlans.toLocaleString()}</div>
                <div className={styles.kpiMeta}>
                  {ov.plans.activePaidPlans} paid · {ov.plans.activeFreePlans} free
                </div>
              </div>

              <div className={styles.kpiCard}>
                <div className={styles.kpiLabel}>AI Humanization Jobs</div>
                <div className={styles.kpiValue}>{ov.jobs.total.toLocaleString()}</div>
                <div className={styles.kpiMeta}>
                  {ov.jobs.completed} completed · {ov.jobs.failed} failed (
                  {ov.jobs.failureRatePercent}%)
                </div>
              </div>

              <div className={styles.kpiCard}>
                <div className={styles.kpiLabel}>AI Tokens &amp; Latency</div>
                <div className={styles.kpiValue}>
                  {(ov.jobs.totalInputTokens + ov.jobs.totalOutputTokens).toLocaleString()}
                </div>
                <div className={styles.kpiMeta}>
                  {ov.jobs.totalInputTokens.toLocaleString()} in /{" "}
                  {ov.jobs.totalOutputTokens.toLocaleString()} out
                  {ov.jobs.avgProcessingDurationMs !== null
                    ? ` · avg ${ov.jobs.avgProcessingDurationMs}ms`
                    : ""}
                </div>
              </div>
            </section>

            <section className={styles.twoCol}>
              <div className={styles.panel}>
                <div className={styles.panelHeader}>
                  <h2 className={styles.panelTitle}>Revenue &amp; Payments</h2>
                  <span className={styles.kpiMeta}>
                    {ov.payments.pendingOrAuthorizedCount} pending · {ov.payments.failedCount}{" "}
                    failed
                  </span>
                </div>
                {ov.payments.byCurrency.length === 0 ? (
                  <p className={styles.emptyState}>No captured payments yet.</p>
                ) : (
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>Currency</th>
                          <th>Gross Captured</th>
                          <th>Fulfilled</th>
                          <th>Refunded</th>
                          <th>Net Revenue</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ov.payments.byCurrency.map((row) => (
                          <tr key={row.currency}>
                            <td className={styles.mono}>{row.currency}</td>
                            <td className={styles.mono}>
                              {formatMinorCurrency(row.grossCapturedInMinorUnits, row.currency)} (
                              {row.capturedCount})
                            </td>
                            <td className={styles.mono}>
                              {formatMinorCurrency(row.fulfilledInMinorUnits, row.currency)} (
                              {row.fulfilledCount})
                            </td>
                            <td className={styles.mono}>
                              {formatMinorCurrency(row.refundedInMinorUnits, row.currency)} (
                              {row.refundCount})
                            </td>
                            <td className={styles.mono}>
                              <strong>{formatMinorCurrency(row.netInMinorUnits, row.currency)}</strong>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className={styles.panel}>
                <div className={styles.panelHeader}>
                  <h2 className={styles.panelTitle}>Credit Economy &amp; Operational Health</h2>
                </div>
                <div className={styles.list}>
                  <div className={styles.listRow}>
                    <span>Available Plan / Promo Credits</span>
                    <strong className={styles.mono}>
                      {ov.credits.availablePlanCredits.toLocaleString()} /{" "}
                      {ov.credits.availablePromoCredits.toLocaleString()}
                    </strong>
                  </div>
                  <div className={styles.listRow}>
                    <span>Reserved / Consumed / Expired</span>
                    <strong className={styles.mono}>
                      {ov.credits.reservedCredits.toLocaleString()} /{" "}
                      {ov.credits.lifetimeConsumed.toLocaleString()} /{" "}
                      {ov.credits.expiredCredits.toLocaleString()}
                    </strong>
                  </div>
                  <div className={styles.listRow}>
                    <span>Failed Webhooks / Stale Reservations</span>
                    <strong className={styles.mono}>
                      {ov.operational.failedWebhooksCount} /{" "}
                      {ov.operational.staleActiveReservationsCount}
                    </strong>
                  </div>
                  <div className={styles.listRow}>
                    <span>Monetary AI Cost</span>
                    <span className={styles.kpiMeta}>
                      {ov.aiCost.available ? "Configured" : "Unavailable"} — {ov.aiCost.note}
                    </span>
                  </div>
                </div>
              </div>
            </section>
          </>
        ) : null}

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <h2 className={styles.panelTitle}>Time-Series Analytics (UTC)</h2>
              <p className={styles.subtitle}>
                Signups, captured vs fulfilled payments, humanizations, and credits.
              </p>
            </div>
            <div className={styles.toolbar}>
              <label className={styles.fieldLabel}>
                <span>From</span>
                <input
                  type="date"
                  className={styles.input}
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label className={styles.fieldLabel}>
                <span>To</span>
                <input
                  type="date"
                  className={styles.input}
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </label>
              <label className={styles.fieldLabel}>
                <span>Granularity</span>
                <select
                  aria-label="Analytics granularity"
                  className={styles.input}
                  value={granularity}
                  onChange={(e) => setGranularity(e.target.value as "day" | "week" | "month")}
                >
                  <option value="day">Daily</option>
                  <option value="week">Weekly</option>
                  <option value="month">Monthly</option>
                </select>
              </label>
            </div>
          </div>

          {analyticsQuery.isLoading ? (
            <div className={styles.skeleton} />
          ) : analyticsQuery.isError ? (
            <div className={styles.errorBanner} role="alert">
              <span>Could not load time-series analytics.</span>
            </div>
          ) : !analyticsQuery.data || analyticsQuery.data.series.length === 0 ? (
            <p className={styles.emptyState}>No activity recorded in the selected date range.</p>
          ) : (
            <>
              <AdminAnalyticsChart series={analyticsQuery.data.series} />
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Period (UTC)</th>
                      <th>New Users</th>
                      <th>Captured / Fulfilled</th>
                      <th>Net Revenue (Minor)</th>
                      <th>Jobs (OK / Fail)</th>
                      <th>Credits Consumed / Expired</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analyticsQuery.data.series.map((pt) => (
                      <tr key={pt.period}>
                        <td className={styles.mono}>{pt.period}</td>
                        <td className={styles.mono}>{pt.newUsers}</td>
                        <td className={styles.mono}>
                          {pt.capturedPaymentsCount} / {pt.fulfilledPaymentsCount}
                        </td>
                        <td className={styles.mono}>{pt.netRevenueInMinorUnits.toLocaleString()}</td>
                        <td className={styles.mono}>
                          {pt.jobsTotal} ({pt.jobsCompleted} / {pt.jobsFailed})
                        </td>
                        <td className={styles.mono}>
                          {pt.creditsConsumed} / {pt.creditsExpired}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>
    </AdminLayout>
  );
}
