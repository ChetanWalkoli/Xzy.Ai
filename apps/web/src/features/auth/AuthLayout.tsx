import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import styles from "./AuthLayout.module.scss";

export function AuthCardLayout({ children }: { children: ReactNode }) {
  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <Link to="/" className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true" />
          <span>xzy.ai</span>
        </Link>
        <nav className={styles.navLinks} aria-label="Account navigation">
          <Link to="/pricing" className={styles.navLink}>
            Pricing
          </Link>
          <Link to="/login" className={styles.navLink}>
            Sign in
          </Link>
          <Link to="/register" className={styles.navLink}>
            Register
          </Link>
        </nav>
      </header>
      <main className={styles.authCenter}>
        <section className={styles.card}>{children}</section>
      </main>
    </div>
  );
}
