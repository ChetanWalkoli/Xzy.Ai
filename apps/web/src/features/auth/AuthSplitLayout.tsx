import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../../components/ui/Icon";
import { useUiStore } from "../../stores/ui.store";
import { AuthBrandPanel, AuthMobileBanner } from "./AuthBrandPanel";
import type { AuthPreviewVariant } from "./AuthProductPreview";
import styles from "./AuthSplitLayout.module.scss";

export interface AuthSplitLayoutProps {
  variant: AuthPreviewVariant;
  mobileNote?: { text: string; meta: string };
  children: ReactNode;
}

export function AuthSplitLayout({ variant, mobileNote, children }: AuthSplitLayoutProps) {
  const theme = useUiStore((s) => s.theme);
  const toggleTheme = useUiStore((s) => s.toggleTheme);

  return (
    <div className={styles.outer}>
      <div className={styles.shell}>
        <main className={styles.left}>
          <header className={styles.leftTop}>
            <Link to="/" className={styles.brand}>
              <span className={styles.brandMark} aria-hidden="true" />
              <span>xzy.ai</span>
            </Link>
            <button
              type="button"
              className={styles.themeBtn}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              title={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              onClick={toggleTheme}
            >
              <Icon name={theme === "light" ? "moon" : "sun"} size={15} />
            </button>
          </header>

          <AuthMobileBanner variant={variant} />

          <div className={styles.formCenter}>
            <div className={styles.formWrap}>{children}</div>
          </div>

          {mobileNote && (
            <div className={styles.mobileNote}>
              <span>{mobileNote.text}</span>
              <span className={styles.mobileNoteMeta}>{mobileNote.meta}</span>
            </div>
          )}

          <footer className={styles.leftFooter}>
            <span>&copy; {new Date().getFullYear()} xzy.ai</span>
            <Link to="/pricing">Pricing</Link>
          </footer>
        </main>

        <AuthBrandPanel variant={variant} />
      </div>
    </div>
  );
}

export interface PasswordVisibilityButtonProps {
  visible: boolean;
  onToggle: () => void;
  targetName?: string;
}

export function PasswordVisibilityButton({
  visible,
  onToggle,
  targetName = "characters"
}: PasswordVisibilityButtonProps) {
  const label = visible ? `Hide ${targetName}` : `Reveal ${targetName}`;
  return (
    <button
      type="button"
      className={styles.eyeBtn}
      onClick={onToggle}
      aria-label={label}
      aria-pressed={visible}
      title={label}
    >
      {visible ? (
        <svg
          width={16}
          height={16}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
          <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
          <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
          <line x1="2" x2="22" y1="2" y2="22" />
        </svg>
      ) : (
        <svg
          width={16}
          height={16}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      )}
    </button>
  );
}
