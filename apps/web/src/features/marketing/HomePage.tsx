import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "../../components/ui/Icon";
import { useUiStore } from "../../stores/ui.store";
import { authApi } from "../auth/auth.api";
import { billingApi } from "../billing/billing.api";
import styles from "./HomePage.module.scss";

type SampleTone = "natural" | "professional" | "academic";

const SAMPLE_ORIGINAL =
  "In today's fast-paced digital landscape, organizations must leverage innovative communication strategies in order to facilitate meaningful stakeholder engagement and optimize overall operational transparency across distributed teams.";

const SAMPLE_REWRITES: Record<SampleTone, { label: string; text: string; words: number }> = {
  natural: {
    label: "Natural · Balanced",
    text: "Distributed teams work better when communication is clear and direct. Sharing regular updates helps stakeholders stay aligned and understand how decisions are made.",
    words: 24
  },
  professional: {
    label: "Professional · Concise",
    text: "Clear, consistent communication keeps distributed teams aligned. Regular updates give stakeholders the visibility they need to track progress and make timely decisions.",
    words: 23
  },
  academic: {
    label: "Academic · Balanced",
    text: "Across distributed organizations, consistent communication practices support stakeholder alignment and improve operational transparency without adding unnecessary reporting overhead.",
    words: 19
  }
};

function formatPrice(priceInPaise: number, currency: string): string {
  if (priceInPaise === 0) return "Free";
  const amount = (priceInPaise / 100).toFixed(0);
  return currency === "INR" ? `₹${amount}` : `${currency} ${amount}`;
}

export function HomePage() {
  const [tone, setTone] = useState<SampleTone>("natural");
  const theme = useUiStore((s) => s.theme);
  const toggleTheme = useUiStore((s) => s.toggleTheme);

  const meQuery = useQuery({ queryKey: ["auth", "me"], queryFn: authApi.me, retry: false });
  const plansQuery = useQuery({ queryKey: ["plans", "public"], queryFn: billingApi.listPlans });

  const user = meQuery.data?.user;
  const activeSample = SAMPLE_REWRITES[tone];

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <Link to="/" className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true" />
            <span>xzy.ai</span>
          </Link>

          <nav className={styles.nav} aria-label="Primary navigation">
            <a href="#workflow" className={`${styles.navLink} ${styles.navLinkHideMobile}`}>
              How it works
            </a>
            <Link to="/pricing" className={styles.navLink}>
              Pricing
            </Link>
            <button
              type="button"
              className={styles.themeBtn}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              title={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              onClick={toggleTheme}
            >
              <Icon name={theme === "light" ? "moon" : "sun"} size={16} />
            </button>
            {user ? (
              <Link to="/dashboard" className={styles.primaryCta}>
                Open Workspace
              </Link>
            ) : (
              <>
                <Link to="/login" className={styles.navLink}>
                  Sign in
                </Link>
                <Link to="/register" className={styles.primaryCta}>
                  Get started
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main className={styles.main}>
        {/* Hero Section */}
        <section className={styles.section}>
          <div className={styles.heroGrid}>
            <div>
              <h1 className={styles.heroTitle}>
                Make rough drafts read like clear human prose.
              </h1>
              <p className={styles.heroLead}>
                xzy.ai is an editorial AI writing workspace that refines stiff or repetitive drafts
                into natural, readable writing while keeping your facts, structure, and intent
                intact.
              </p>

              <div className={styles.heroActions}>
                <Link to={user ? "/humanizer" : "/register"} className={styles.primaryCta}>
                  <Icon name="pen" size={16} />
                  <span>{user ? "Open Humanizer" : "Start writing free"}</span>
                </Link>
                <Link to="/pricing" className={styles.secondaryCta}>
                  <span>View pricing</span>
                  <Icon name="arrow-right" size={15} />
                </Link>
              </div>

              <div className={styles.heroFootnote}>
                1 credit per 100 input words · 30-day prepaid plans · No recurring auto-charge
              </div>
            </div>

            <div className={styles.proofSheet} aria-label="Interactive rewrite preview">
              <div className={styles.proofHeader}>
                <span className={styles.proofLabel}>Draft proof sheet</span>
                <div className={styles.toneTabs} role="tablist" aria-label="Sample rewrite tone">
                  {(["natural", "professional", "academic"] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={tone === key}
                      className={`${styles.toneTab} ${tone === key ? styles.toneTabActive : ""}`}
                      onClick={() => setTone(key)}
                    >
                      {key.charAt(0).toUpperCase() + key.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.proofBody}>
                <div className={styles.proofPane}>
                  <div className={styles.paneTag}>Original draft · 29 words</div>
                  <p className={`${styles.proofText} ${styles.proofTextMuted}`}>
                    {SAMPLE_ORIGINAL}
                  </p>
                </div>

                <div className={`${styles.proofPane} ${styles.proofPaneEdited}`}>
                  <div className={styles.paneTag}>
                    Refined · {activeSample.label} · {activeSample.words} words
                  </div>
                  <p className={styles.proofText}>{activeSample.text}</p>
                </div>
              </div>

              <div className={styles.proofFooter}>
                <span>Meaning &amp; facts preserved</span>
                <span>Estimated cost: 1 credit</span>
              </div>
            </div>
          </div>
        </section>

        {/* Capabilities */}
        <section className={`${styles.section} ${styles.sectionBordered}`}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Built for writers who care about precision</h2>
            <p className={styles.sectionSubtitle}>
              Every part of the workspace is designed around predictable editing controls, clear
              credit accounting, and private document management.
            </p>
          </div>

          <div className={styles.threeCol}>
            <article className={styles.card}>
              <div className={styles.cardIcon}>
                <Icon name="pen" size={18} />
              </div>
              <h3 className={styles.cardTitle}>Configurable editorial controls</h3>
              <p className={styles.cardDesc}>
                Choose between Natural, Professional, Casual, and Academic tones with Balanced,
                Conversational, or Concise styles and three rewrite strengths.
              </p>
            </article>

            <article className={styles.card}>
              <div className={styles.cardIcon}>
                <Icon name="credits" size={18} />
              </div>
              <h3 className={styles.cardTitle}>Transparent credit ledger</h3>
              <p className={styles.cardDesc}>
                See the exact credit estimate before submitting. Credits are reserved per job and
                automatically refunded if a job is cancelled or fails.
              </p>
            </article>

            <article className={styles.card}>
              <div className={styles.cardIcon}>
                <Icon name="lock" size={18} />
              </div>
              <h3 className={styles.cardTitle}>Privacy &amp; account controls</h3>
              <p className={styles.cardDesc}>
                Manage active browser sessions, download a complete JSON export of your personal
                data, or request permanent account deletion directly from your workspace.
              </p>
            </article>
          </div>
        </section>

        {/* How It Works */}
        <section id="workflow" className={`${styles.section} ${styles.sectionBordered}`}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Three quiet steps from draft to final copy</h2>
            <p className={styles.sectionSubtitle}>
              No prompt engineering or cluttered toolbars. Paste your draft, review the revision,
              and keep what works.
            </p>
          </div>

          <div className={styles.threeCol}>
            <article className={styles.card}>
              <span className={styles.stepNum}>01 / DRAFT</span>
              <h3 className={styles.cardTitle}>Paste text and set your voice</h3>
              <p className={styles.cardDesc}>
                Enter your draft into the split editor, verify your live word count and credit
                estimate, and select the tone and strength that fit your audience.
              </p>
            </article>

            <article className={styles.card}>
              <span className={styles.stepNum}>02 / REVIEW</span>
              <h3 className={styles.cardTitle}>Compare and edit side-by-side</h3>
              <p className={styles.cardDesc}>
                Inspect the refined version alongside your original text, make direct edits inline,
                or run another pass with adjusted strength.
              </p>
            </article>

            <article className={styles.card}>
              <span className={styles.stepNum}>03 / LIBRARY</span>
              <h3 className={styles.cardTitle}>Save documents and revisit history</h3>
              <p className={styles.cardDesc}>
                Store finished drafts in My Documents with original and rewritten versions paired
                together, or retrieve past runs from your Humanization History.
              </p>
            </article>
          </div>
        </section>

        {/* Live Pricing Preview */}
        <section className={`${styles.section} ${styles.sectionBordered}`}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Prepaid plans with straightforward credit limits</h2>
            <p className={styles.sectionSubtitle}>
              Start free or pick a 30-day prepaid pass. No surprise recurring charges.
            </p>
          </div>

          {plansQuery.data?.plans && plansQuery.data.plans.length > 0 ? (
            <div className={styles.planGrid}>
              {plansQuery.data.plans.map((plan) => (
                <article
                  key={plan.id}
                  className={`${styles.planCard} ${
                    plan.slug === "pro" ? styles.planCardFeatured : ""
                  }`}
                >
                  <div>
                    <h3 className={styles.cardTitle}>{plan.name}</h3>
                    <div className={styles.planPrice}>
                      {formatPrice(plan.priceInPaise, plan.currency)}
                    </div>
                    <p className={styles.planMeta}>
                      {plan.credits.toLocaleString()} credits · {plan.wordLimit.toLocaleString()}{" "}
                      words/job
                      {plan.durationDays > 0 ? ` · ${plan.durationDays} days` : ""}
                    </p>
                    <p className={styles.cardDesc}>{plan.description}</p>
                  </div>
                  <Link
                    to={plan.priceInPaise === 0 ? "/register" : "/pricing"}
                    className={plan.slug === "pro" ? styles.primaryCta : styles.secondaryCta}
                  >
                    {plan.priceInPaise === 0 ? "Start free" : `View ${plan.name}`}
                  </Link>
                </article>
              ))}
            </div>
          ) : (
            <Link to="/pricing" className={styles.secondaryCta}>
              View all plans &amp; pricing
            </Link>
          )}
        </section>

        {/* FAQ */}
        <section className={`${styles.section} ${styles.sectionBordered}`}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Frequently asked questions</h2>
          </div>

          <div className={styles.faqList}>
            <details className={styles.faqItem}>
              <summary>How are credits calculated?</summary>
              <p>
                Each humanization job uses 1 credit per 100 input words, rounded up. You always see
                the exact estimate before submitting, and credits are refunded automatically if a
                job fails or is cancelled.
              </p>
            </details>

            <details className={styles.faqItem}>
              <summary>Do paid plans automatically renew?</summary>
              <p>
                No. Paid plans are 30-day prepaid passes paid via Razorpay Checkout with no
                automatic recurring charges.
              </p>
            </details>

            <details className={styles.faqItem}>
              <summary>What happens to unused credits when I switch to a new paid plan?</summary>
              <p>
                Your new paid plan activates immediately for 30 days, while any unused credits from
                your previous plan remain usable until their original expiration date. Expiring
                credits are always consumed earliest-expiry-first.
              </p>
            </details>

            <details className={styles.faqItem}>
              <summary>Can I export or delete my personal data?</summary>
              <p>
                Yes. Authenticated users can download a JSON export of their account data or submit
                a permanent account deletion request directly from the Privacy page.
              </p>
            </details>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true" />
            <span>xzy.ai</span>
          </div>
          <div className={styles.footerLinks}>
            <Link to="/pricing">Pricing</Link>
            <Link to="/privacy-policy">Privacy Policy</Link>
            <Link to="/terms">Terms</Link>
            <Link to="/refund-policy">Refunds</Link>
            <Link to="/login">Sign in</Link>
            <Link to="/register">Create account</Link>
          </div>
          <span>Editorial AI writing workspace</span>
        </div>
      </footer>
    </div>
  );
}
