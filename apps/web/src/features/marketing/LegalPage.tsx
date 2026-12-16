import { Link } from "react-router-dom";
import styles from "./LegalPage.module.scss";

export type LegalDocKind = "privacy" | "terms" | "refund";

interface LegalPageProps {
  kind: LegalDocKind;
}

const SUPPORT_EMAIL =
  import.meta.env.VITE_SUPPORT_EMAIL?.trim() || "Configured prior to commercial launch via Support";
const GRIEVANCE_OFFICER =
  import.meta.env.VITE_GRIEVANCE_OFFICER?.trim() ||
  "Appointed Grievance Officer contact published prior to commercial launch";

export function LegalPage({ kind }: LegalPageProps) {
  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <Link to="/" className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true" />
            <span>xzy.ai</span>
          </Link>

          <nav className={styles.nav} aria-label="Legal navigation">
            <Link to="/pricing">Pricing</Link>
            <Link to="/privacy-policy">Privacy</Link>
            <Link to="/terms">Terms</Link>
            <Link to="/refund-policy">Refunds</Link>
            <Link to="/login">Sign in</Link>
          </nav>
        </div>
      </header>

      <main className={styles.main}>
        <article className={styles.card}>
          {kind === "privacy" && (
            <>
              <div className={styles.kicker}>Privacy &amp; DPDP Disclosure</div>
              <h1 className={styles.title}>Privacy Policy</h1>
              <p className={styles.updated}>Effective status: Pre-commercial beta policy</p>

              <section className={styles.section}>
                <h2>1. Information We Collect</h2>
                <ul>
                  <li>
                    <strong>Account data:</strong> Name, email address, Argon2id-hashed password,
                    email verification status, and optional administrator MFA configuration.
                  </li>
                  <li>
                    <strong>Workspace &amp; writing data:</strong> Input drafts, rewritten outputs,
                    saved documents, and support messages you submit while using xzy.ai.
                  </li>
                  <li>
                    <strong>Security &amp; billing records:</strong> Session metadata, IP-based
                    abuse/audit logs, Razorpay order/payment identifiers, and append-only credit
                    ledger transactions.
                  </li>
                </ul>
              </section>

              <section className={styles.section}>
                <h2>2. Third-Party Data Processors</h2>
                <ul>
                  <li>
                    <strong>Google Gemini API:</strong> Processes submitted writing drafts solely to
                    generate rewritten text under a commercial non-training API tier.
                  </li>
                  <li>
                    <strong>Razorpay:</strong> Processes payment checkouts and webhooks for 30-day
                    prepaid passes. Card/UPI credentials are handled directly by Razorpay.
                  </li>
                  <li>
                    <strong>Infrastructure &amp; Email Providers:</strong> MongoDB Atlas (database),
                    transactional SMTP provider (verification, password reset, billing alerts), and
                    Sentry (PII-scrubbed error telemetry when enabled).
                  </li>
                </ul>
              </section>

              <section className={styles.section}>
                <h2>3. Your Rights (Data Export &amp; Account Deletion)</h2>
                <p>
                  Authenticated users can download a complete JSON export of their account data or
                  trigger permanent account deletion from the{" "}
                  <Link to="/privacy">Privacy &amp; Data Controls</Link> page. Account deletion
                  revokes all active sessions, deletes saved documents and writing text, and
                  anonymizes personal identifiers while preserving anonymized payment, credit
                  ledger, and audit records required for statutory accounting.
                </p>
              </section>

              <section className={styles.section}>
                <h2>4. DPDP Grievance Officer</h2>
                <p>
                  <strong>Grievance Officer:</strong> {GRIEVANCE_OFFICER}
                  <br />
                  <strong>Support Contact:</strong> {SUPPORT_EMAIL} (or via{" "}
                  <Link to="/support">Help &amp; Support</Link> when signed in).
                </p>
              </section>
            </>
          )}

          {kind === "terms" && (
            <>
              <div className={styles.kicker}>Service Terms</div>
              <h1 className={styles.title}>Terms of Service</h1>
              <p className={styles.updated}>Effective status: Pre-commercial beta terms</p>

              <section className={styles.section}>
                <h2>1. Account &amp; Eligibility</h2>
                <p>
                  You must provide an accurate, non-disposable email address, verify your account,
                  and safeguard your credentials. Automated abuse, credential stuffing, or attempts
                  to bypass rate limits or credit accounting may result in account suspension.
                </p>
              </section>

              <section className={styles.section}>
                <h2>2. Credits &amp; 30-Day Prepaid Passes</h2>
                <ul>
                  <li>Humanization jobs consume 1 credit per 100 input words, rounded up.</li>
                  <li>
                    Credits are reserved before processing and automatically refunded if a job
                    fails or is cancelled.
                  </li>
                  <li>
                    Paid plans are 30-day prepaid passes without automatic recurring renewal. Unused
                    credits expire at the end of their grant validity period unless explicitly
                    stated otherwise.
                  </li>
                </ul>
              </section>

              <section className={styles.section}>
                <h2>3. Acceptable Use &amp; Content Ownership</h2>
                <p>
                  You retain ownership of the drafts you submit and the outputs generated for your
                  account. You are responsible for ensuring your use of xzy.ai complies with
                  applicable laws and institutional academic or editorial policies.
                </p>
              </section>
            </>
          )}

          {kind === "refund" && (
            <>
              <div className={styles.kicker}>Billing &amp; Refunds</div>
              <h1 className={styles.title}>Refund &amp; Cancellation Policy</h1>
              <p className={styles.updated}>Effective status: Pre-commercial beta policy</p>

              <section className={styles.section}>
                <h2>1. Non-Recurring Prepaid Passes</h2>
                <p>
                  All paid plans on xzy.ai are one-time 30-day prepaid passes. Because there are no
                  auto-renewing subscriptions, you will not be charged again unless you explicitly
                  purchase another pass.
                </p>
              </section>

              <section className={styles.section}>
                <h2>2. Automatic Credit Refunds for Failed Jobs</h2>
                <p>
                  If an AI humanization job fails due to an upstream timeout, provider outage, or
                  validation error, the reserved credits for that job are automatically returned to
                  your wallet.
                </p>
              </section>

              <section className={styles.section}>
                <h2>3. Payment Disputes &amp; Duplicate Charges</h2>
                <p>
                  If a Razorpay payment succeeds but your plan is delayed, or if you encounter a
                  duplicate charge, please open a billing ticket in{" "}
                  <Link to="/support">Help &amp; Support</Link> with your Razorpay order/payment ID.
                  Commercial refund eligibility windows are finalized prior to enabling live billing.
                </p>
              </section>
            </>
          )}

          <div className={styles.notice}>
            Notice: Final legal entity details, commercial pricing, GST treatment, and Grievance
            Officer contact details must be reviewed and finalized before enabling live commercial
            billing.
          </div>
        </article>
      </main>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <span>xzy.ai — Editorial AI Writing Workspace</span>
          <div className={styles.footerLinks}>
            <Link to="/">Home</Link>
            <Link to="/pricing">Pricing</Link>
            <Link to="/privacy-policy">Privacy Policy</Link>
            <Link to="/terms">Terms of Service</Link>
            <Link to="/refund-policy">Refund Policy</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
