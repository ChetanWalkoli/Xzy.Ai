import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { DashboardLayout } from "../../components/DashboardLayout";
import { authApi } from "../auth/auth.api";
import { dashboardApi } from "./dashboard.api";
import authStyles from "../auth/AuthLayout.module.scss";
import styles from "./DashboardPages.module.scss";

export function DashboardOverviewPage() {
  const meQuery = useQuery({ queryKey: ["auth", "me"], queryFn: authApi.me });
  const overviewQuery = useQuery({
    queryKey: ["dashboard", "overview"],
    queryFn: dashboardApi.getOverview
  });

  const user = meQuery.data?.user;
  const overview = overviewQuery.data;

  return (
    <DashboardLayout title="Overview">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>
              {user ? `Welcome back, ${user.name}` : "Account Overview"}
            </h1>
            <p className={styles.subtitle}>
              Monitor your active plan, credit balance, recent humanizations, and saved documents.
            </p>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <Link
              to="/humanizer"
              className={authStyles.button}
              style={{ width: "auto", padding: "0 14px", lineHeight: "40px", textDecoration: "none" }}
            >
              Open Humanizer
            </Link>
            <Link
              to="/documents"
              className={authStyles.secondaryButton}
              style={{ width: "auto", padding: "0 14px", lineHeight: "34px", textDecoration: "none" }}
            >
              My Documents
            </Link>
          </div>
        </div>

        {user && !user.emailVerified && (
          <div className={authStyles.alertError} role="alert">
            Your email is not verified yet.{" "}
            <Link to="/security" style={{ color: "inherit", fontWeight: 600 }}>
              Verify in Security
            </Link>{" "}
            before using the Humanizer or purchasing a plan.
          </div>
        )}

        {overviewQuery.isLoading ? (
          <div className={styles.kpiGrid} aria-busy="true" aria-label="Loading dashboard metrics">
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
          </div>
        ) : overviewQuery.isError ? (
          <div className={authStyles.alertError} role="alert">
            Could not load dashboard overview.{" "}
            <button
              type="button"
              className={authStyles.secondaryButton}
              style={{ width: "auto", marginLeft: "8px" }}
              onClick={() => void overviewQuery.refetch()}
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            <section className={styles.kpiGrid} aria-label="Account summary metrics">
              <div className={styles.kpiCard}>
                <div className={styles.kpiLabel}>Available Credits</div>
                <div className={styles.kpiValue}>
                  {overview?.wallet.availableCredits.toLocaleString() ?? 0}
                </div>
                <div className={styles.kpiMeta}>
                  Reserved: {overview?.wallet.reservedCredits.toLocaleString() ?? 0}
                </div>
              </div>

              <div className={styles.kpiCard}>
                <div className={styles.kpiLabel}>Active Plan</div>
                <div className={styles.kpiValue} style={{ fontSize: "18px", fontFamily: "var(--font-sans)" }}>
                  {overview?.activePlan?.planName ?? "No active plan"}
                </div>
                <div className={styles.kpiMeta}>
                  {overview?.activePlan?.expiresAt
                    ? `Expires ${new Date(overview.activePlan.expiresAt).toLocaleDateString()}`
                    : "No expiration"}
                </div>
              </div>

              <div className={styles.kpiCard}>
                <div className={styles.kpiLabel}>Completed Humanizations</div>
                <div className={styles.kpiValue}>
                  {overview?.stats.completedJobs.toLocaleString() ?? 0}
                </div>
                <div className={styles.kpiMeta}>
                  {overview?.stats.totalWordsHumanized.toLocaleString() ?? 0} words processed
                </div>
              </div>

              <div className={styles.kpiCard}>
                <div className={styles.kpiLabel}>Saved Documents</div>
                <div className={styles.kpiValue}>
                  {overview?.stats.totalDocuments.toLocaleString() ?? 0}
                </div>
                <div className={styles.kpiMeta}>
                  Total jobs: {overview?.stats.totalJobs.toLocaleString() ?? 0}
                </div>
              </div>
            </section>

            <div className={styles.twoCol}>
              <section className={styles.panel}>
                <div className={styles.panelHeader}>
                  <h2 className={styles.panelTitle}>Recent Humanizations</h2>
                  <Link to="/humanizer/history" className={authStyles.link}>
                    View all
                  </Link>
                </div>
                {overview?.recentJobs.length === 0 ? (
                  <p className={styles.subtitle}>
                    No humanization jobs yet. Open the Humanizer to process your first text.
                  </p>
                ) : (
                  <div className={styles.list}>
                    {overview?.recentJobs.map((job) => (
                      <div key={job.jobId} className={styles.listRow}>
                        <div>
                          <div style={{ fontSize: "13px", fontWeight: 600 }}>
                            {job.inputWordCount} words · {job.settings.tone}
                          </div>
                          <div className={styles.kpiMeta}>
                            {new Date(job.createdAt).toLocaleString()}
                          </div>
                        </div>
                        <span style={{ fontSize: "12px", fontWeight: 600 }}>{job.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className={styles.panel}>
                <div className={styles.panelHeader}>
                  <h2 className={styles.panelTitle}>Recent Payments</h2>
                  <Link to="/billing" className={authStyles.link}>
                    Manage billing
                  </Link>
                </div>
                {overview?.recentPayments.length === 0 ? (
                  <p className={styles.subtitle}>No payments recorded yet.</p>
                ) : (
                  <div className={styles.list}>
                    {overview?.recentPayments.map((pay) => (
                      <div key={pay.id} className={styles.listRow}>
                        <div>
                          <div style={{ fontSize: "13px", fontWeight: 600 }}>
                            {pay.planSnapshot.name} · {(pay.amountInPaise / 100).toFixed(2)} {pay.currency}
                          </div>
                          <div className={styles.kpiMeta}>
                            {new Date(pay.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                        <span style={{ fontSize: "12px", fontWeight: 600 }}>{pay.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
