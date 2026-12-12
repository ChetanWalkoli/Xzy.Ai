import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { DashboardLayout } from "../../components/DashboardLayout";
import { Icon } from "../../components/ui/Icon";
import { authApi } from "../auth/auth.api";
import { dashboardApi } from "./dashboard.api";
import styles from "./DashboardPages.module.scss";

function statusBadgeClass(status: string): string {
  const upper = status.toUpperCase();
  if (upper === "COMPLETED" || upper === "CAPTURED" || upper === "ACTIVE") {
    return `${styles.badge} ${styles.badgeSuccess}`;
  }
  if (upper === "FAILED" || upper === "CANCELLED" || upper === "EXPIRED") {
    return `${styles.badge} ${styles.badgeError}`;
  }
  if (upper === "PROCESSING" || upper === "QUEUED" || upper === "PENDING" || upper === "AUTHORIZED") {
    return `${styles.badge} ${styles.badgeWarning}`;
  }
  return styles.badge ?? "";
}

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
              {user ? `Welcome back, ${user.name}` : "Workspace overview"}
            </h1>
            <p className={styles.subtitle}>
              Monitor your active plan, credit balance, recent humanizations, and saved documents.
            </p>
          </div>
          <div className={styles.actionsRow}>
            <Link to="/humanizer" className={styles.primaryButton}>
              <Icon name="pen" size={16} />
              <span>Open Humanizer</span>
            </Link>
            <Link to="/documents" className={styles.secondaryButton}>
              <Icon name="documents" size={16} />
              <span>My Documents</span>
            </Link>
          </div>
        </div>

        {user && !user.emailVerified && (
          <div className={styles.errorBanner} role="alert">
            <span>
              Your email is not verified yet.{" "}
              <Link to="/security" className={styles.sectionLink}>
                Verify in Security
              </Link>{" "}
              before using the Humanizer or purchasing a plan.
            </span>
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
          <div className={styles.errorBanner} role="alert">
            <span>Could not load dashboard overview.</span>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => void overviewQuery.refetch()}
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            <section className={styles.kpiGrid} aria-label="Account summary metrics">
              <div className={`${styles.kpiCard} ${styles.kpiCardAccent}`}>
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
                <div className={styles.kpiValueText}>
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

            <div className={styles.weightedGrid}>
              <section className={styles.panel}>
                <div className={styles.panelHeader}>
                  <h2 className={styles.panelTitle}>Recent Humanizations</h2>
                  <Link to="/humanizer/history" className={styles.sectionLink}>
                    View all
                  </Link>
                </div>
                {overview?.recentJobs.length === 0 ? (
                  <p className={styles.emptyState}>
                    No humanization jobs yet. Open the Humanizer to process your first text.
                  </p>
                ) : (
                  <div className={styles.list}>
                    {overview?.recentJobs.map((job) => (
                      <div key={job.jobId} className={styles.listRow}>
                        <div>
                          <div className={styles.rowTitle}>
                            <span className={styles.mono}>{job.inputWordCount}</span> words ·{" "}
                            {job.settings.tone}
                          </div>
                          <div className={styles.kpiMeta}>
                            {new Date(job.createdAt).toLocaleString()}
                          </div>
                        </div>
                        <span className={statusBadgeClass(job.status)}>{job.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className={styles.panel}>
                <div className={styles.panelHeader}>
                  <h2 className={styles.panelTitle}>Recent Payments</h2>
                  <Link to="/billing" className={styles.sectionLink}>
                    Manage billing
                  </Link>
                </div>
                {overview?.recentPayments.length === 0 ? (
                  <p className={styles.emptyState}>No payments recorded yet.</p>
                ) : (
                  <div className={styles.list}>
                    {overview?.recentPayments.map((pay) => (
                      <div key={pay.id} className={styles.listRow}>
                        <div>
                          <div className={styles.rowTitle}>
                            {pay.planSnapshot.name} ·{" "}
                            <span className={styles.mono}>
                              {(pay.amountInPaise / 100).toFixed(2)} {pay.currency}
                            </span>
                          </div>
                          <div className={styles.kpiMeta}>
                            {new Date(pay.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                        <span className={statusBadgeClass(pay.status)}>{pay.status}</span>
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
