import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "../../lib/api-client";
import { authApi } from "../auth/auth.api";
import { billingApi } from "./billing.api";
import { usePlanCheckout } from "./usePlanCheckout";
import authStyles from "../auth/AuthLayout.module.scss";
import styles from "./BillingPages.module.scss";

function formatPrice(priceInPaise: number, currency: string): string {
  if (priceInPaise === 0) return "Free";
  const amount = (priceInPaise / 100).toFixed(0);
  return currency === "INR" ? `₹${amount}` : `${currency} ${amount}`;
}

export function PricingPage() {
  const queryClient = useQueryClient();
  const meQuery = useQuery({ queryKey: ["auth", "me"], queryFn: authApi.me, retry: false });
  const plansQuery = useQuery({ queryKey: ["plans", "public"], queryFn: billingApi.listPlans });
  const currentPlanQuery = useQuery({
    queryKey: ["billing", "plan"],
    queryFn: billingApi.getCurrentPlan,
    enabled: Boolean(meQuery.data?.user),
    retry: false
  });

  const checkout = usePlanCheckout(meQuery.data?.user);

  const activateFreeMutation = useMutation({
    mutationFn: billingApi.activateFreePlan,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["billing", "plan"] });
      await queryClient.invalidateQueries({ queryKey: ["credits"] });
    }
  });

  const activeSlug = currentPlanQuery.data?.activePlan?.planSlug ?? null;
  const paymentsConfigured = plansQuery.data?.paymentsConfigured ?? false;
  const user = meQuery.data?.user;

  return (
    <div className={authStyles.page}>
      <header className={authStyles.topbar}>
        <Link to="/" className={authStyles.brand}>
          xzy.ai
        </Link>
        <nav className={authStyles.navLinks}>
          <Link to="/pricing" className={authStyles.navLink}>
            Pricing
          </Link>
          {user ? (
            <>
              <Link to="/humanizer" className={authStyles.navLink}>
                Humanizer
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
            </>
          ) : (
            <Link to="/login" className={authStyles.navLink}>
              Sign in
            </Link>
          )}
        </nav>
      </header>

      <main className={styles.container}>
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Plans &amp; Pricing</h1>
            <p className={styles.subtitle}>
              Transparent credit allowances (1 credit per 100 input words, rounded up).
            </p>
          </div>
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

        {activateFreeMutation.isError && (
          <div className={authStyles.alertError} role="alert">
            {activateFreeMutation.error instanceof ApiClientError
              ? activateFreeMutation.error.message
              : "Could not activate free plan."}
          </div>
        )}

        {plansQuery.isLoading && <p className={styles.subtitle}>Loading plans...</p>}
        {plansQuery.isError && (
          <div className={authStyles.alertError} role="alert">
            Failed to load plans.
          </div>
        )}

        <section className={styles.planGrid}>
          {plansQuery.data?.plans.map((plan) => {
            const isCurrent = activeSlug === plan.slug;
            return (
              <article
                key={plan.id}
                className={`${styles.planCard} ${isCurrent ? styles.planCardActive : ""}`}
              >
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong>{plan.name}</strong>
                    {isCurrent && <span className={styles.planBadge}>Current plan</span>}
                  </div>
                  <div className={styles.price}>{formatPrice(plan.priceInPaise, plan.currency)}</div>
                  <p className={styles.subtitle} style={{ marginBottom: "12px" }}>
                    {plan.durationDays > 0 ? `${plan.durationDays}-day prepaid pass` : "Starter tier"} ·{" "}
                    {plan.credits.toLocaleString()} credits · {plan.wordLimit.toLocaleString()} words/job
                  </p>
                  <p className={styles.subtitle} style={{ marginBottom: "12px" }}>
                    {plan.description}
                  </p>
                  <ul className={styles.featureList}>
                    {plan.features.map((feat) => (
                      <li key={feat}>{feat}</li>
                    ))}
                  </ul>
                </div>

                {plan.priceInPaise === 0 ? (
                  user ? (
                    <button
                      type="button"
                      className={authStyles.button}
                      disabled={isCurrent || activateFreeMutation.isPending}
                      onClick={() => activateFreeMutation.mutate()}
                    >
                      {isCurrent
                        ? "Active"
                        : activateFreeMutation.isPending
                          ? "Activating..."
                          : "Activate Free Plan"}
                    </button>
                  ) : (
                    <Link
                      to="/register"
                      className={authStyles.button}
                      style={{ textAlign: "center", lineHeight: "40px", textDecoration: "none" }}
                    >
                      Get started free
                    </Link>
                  )
                ) : !user ? (
                  <Link
                    to="/login"
                    className={authStyles.secondaryButton}
                    style={{ textAlign: "center", lineHeight: "34px", textDecoration: "none" }}
                  >
                    Sign in to purchase
                  </Link>
                ) : !paymentsConfigured ? (
                  <button type="button" className={authStyles.secondaryButton} disabled>
                    Payments unavailable
                  </button>
                ) : !user.emailVerified ? (
                  <Link
                    to="/security"
                    className={authStyles.secondaryButton}
                    style={{ textAlign: "center", lineHeight: "34px", textDecoration: "none" }}
                  >
                    Verify email to purchase
                  </Link>
                ) : (
                  <button
                    type="button"
                    className={authStyles.button}
                    disabled={checkout.isBusy}
                    onClick={() => void checkout.startCheckout(plan)}
                  >
                    {checkout.activePlanId === plan.id && checkout.isBusy
                      ? "Processing..."
                      : `Purchase ${plan.name}`}
                  </button>
                )}
              </article>
            );
          })}
        </section>
      </main>
    </div>
  );
}
