import { useEffect, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { authApi } from "../features/auth/auth.api";
import { useUiStore } from "../stores/ui.store";
import styles from "./DashboardLayout.module.scss";

interface AdminLayoutProps {
  title: string;
  children: ReactNode;
}

export function AdminLayout({ title, children }: AdminLayoutProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { theme, mobileNavOpen, toggleTheme, setMobileNavOpen } = useUiStore();

  const logoutMutation = useMutation({
    mutationFn: authApi.logout,
    onSuccess: () => {
      queryClient.clear();
      navigate("/login", { replace: true });
    }
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && mobileNavOpen) {
        setMobileNavOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileNavOpen, setMobileNavOpen]);

  const navClass = ({ isActive }: { isActive: boolean }) =>
    `${styles.navItem} ${isActive ? styles.navItemActive : ""}`;

  return (
    <div className={styles.shell}>
      {mobileNavOpen && (
        <div
          className={styles.backdrop}
          aria-hidden="true"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      <aside
        className={`${styles.sidebar} ${mobileNavOpen ? styles.sidebarOpen : ""}`}
        aria-label="Admin navigation"
      >
        <div className={styles.brandRow}>
          <Link to="/admin" className={styles.brand} onClick={() => setMobileNavOpen(false)}>
            xzy.ai
          </Link>
          <span
            style={{
              fontSize: "11px",
              fontWeight: 700,
              padding: "2px 8px",
              borderRadius: "999px",
              background: "var(--status-error-bg)",
              color: "var(--status-error-text)",
              letterSpacing: "0.04em"
            }}
          >
            ADMIN
          </span>
          <button
            type="button"
            className={styles.mobileCloseButton}
            aria-label="Close navigation menu"
            onClick={() => setMobileNavOpen(false)}
          >
            ✕
          </button>
        </div>

        <nav className={styles.navGroup} aria-label="Administration">
          <span className={styles.navLabel}>Operations</span>
          <NavLink to="/admin" end className={navClass} onClick={() => setMobileNavOpen(false)}>
            Overview &amp; Analytics
          </NavLink>
          <NavLink to="/admin/users" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Users &amp; Credits
          </NavLink>
          <NavLink to="/admin/plans" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Plans
          </NavLink>
          <NavLink to="/admin/payments" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Payments &amp; Webhooks
          </NavLink>
          <NavLink to="/admin/jobs" className={navClass} onClick={() => setMobileNavOpen(false)}>
            AI Jobs
          </NavLink>
          <NavLink
            to="/admin/support"
            className={navClass}
            onClick={() => setMobileNavOpen(false)}
          >
            Support Queue
          </NavLink>
          <NavLink
            to="/admin/audit-logs"
            className={navClass}
            onClick={() => setMobileNavOpen(false)}
          >
            Audit Logs
          </NavLink>

          <span className={styles.navLabel}>Workspace</span>
          <NavLink to="/dashboard" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Back to User App
          </NavLink>
          <NavLink to="/admin/mfa" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Admin MFA
          </NavLink>
        </nav>
      </aside>

      <div className={styles.mainColumn}>
        <header className={styles.topbar}>
          <div className={styles.topbarLeft}>
            <button
              type="button"
              className={styles.menuButton}
              aria-label="Open admin navigation menu"
              aria-expanded={mobileNavOpen}
              onClick={() => setMobileNavOpen(true)}
            >
              ☰
            </button>
            <span className={styles.pageTitle}>{title}</span>
          </div>

          <div className={styles.topbarRight}>
            <span
              className={styles.creditsBadge}
              style={{
                background: "var(--status-error-bg)",
                color: "var(--status-error-text)",
                borderColor: "var(--border-default)"
              }}
            >
              Admin MFA Active
            </span>
            <button
              type="button"
              className={styles.iconButton}
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
            >
              {theme === "light" ? "Dark" : "Light"}
            </button>
            <button
              type="button"
              className={styles.iconButton}
              onClick={() => logoutMutation.mutate()}
              disabled={logoutMutation.isPending}
            >
              Sign out
            </button>
          </div>
        </header>

        <main className={styles.content}>{children}</main>
      </div>
    </div>
  );
}
