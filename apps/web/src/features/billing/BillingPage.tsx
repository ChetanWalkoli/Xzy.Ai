import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "../../lib/api-client";
import { billingApi } from "./billing.api";
import authStyles from "../auth/AuthLayout.module.scss";
import styles from "./BillingPages.module.scss";

export function BillingPage() {
  const queryClient = useQueryClient();
  const currentQuery = useQuery({ queryKey: ["billing", "plan"], queryFn: billingApi.getCurrentPlan });
  const plansQuery = useQuery({ queryKey: ["plans", "public"], queryFn: billingApi.listPlans });

  const activateFreeMutation = useMutation({
    mutationFn: billingApi.activateFreePlan,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["billing", "plan"] });
      await queryClient.invalidateQueries({ queryKey: ["credits"] });
    }
  });

  const activePlan = currentQuery.data?.activePlan;
  const plan = currentQuery.data?.plan;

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
          <p className={styles.subtitle}>View your current plan assignment and upgrade options.</p>
        </div>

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
            Available Upgrades
          </h2>
          <p className={styles.subtitle} style={{ marginBottom: "16px" }}>
            Paid 30-day Razorpay checkout will be enabled in Phase 5.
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
                  <button type="button" className={authStyles.secondaryButton} disabled>
                    Upgrade (Phase 5)
                  </button>
                </div>
              ))}
          </div>
        </section>
      </main>
    </div>
  );
}
