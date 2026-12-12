import { useEffect, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authApi } from "../features/auth/auth.api";
import { billingApi } from "../features/billing/billing.api";
import { notificationsApi } from "../features/notifications/notifications.api";
import { useUiStore } from "../stores/ui.store";
import styles from "./DashboardLayout.module.scss";

interface DashboardLayoutProps {
  title: string;
  children: ReactNode;
}

export function DashboardLayout({ title, children }: DashboardLayoutProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { theme, mobileNavOpen, toggleTheme, setMobileNavOpen } = useUiStore();

  const summaryQuery = useQuery({
    queryKey: ["credits", "summary"],
    queryFn: billingApi.getSummary
  });

  const unreadQuery = useQuery({
    queryKey: ["notifications", "unreadBadge"],
    queryFn: () => notificationsApi.list({ page: 1, limit: 1, unreadOnly: true }),
    refetchInterval: 60_000
  });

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

  const credits = summaryQuery.data?.wallet?.availableCredits ?? 0;
  const unreadCount = unreadQuery.data?.unreadCount ?? 0;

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
        aria-label="Dashboard navigation"
      >
        <div className={styles.brandRow}>
          <Link to="/dashboard" className={styles.brand} onClick={() => setMobileNavOpen(false)}>
            xzy.ai
          </Link>
        </div>

        <nav className={styles.navGroup} aria-label="Workspace">
          <div className={styles.navLabel}>Workspace</div>
          <NavLink to="/dashboard" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Overview
          </NavLink>
          <NavLink
            to="/humanizer"
            end
            className={navClass}
            onClick={() => setMobileNavOpen(false)}
          >
            Humanizer
          </NavLink>
          <NavLink
            to="/humanizer/history"
            className={navClass}
            onClick={() => setMobileNavOpen(false)}
          >
            History
          </NavLink>
          <NavLink to="/documents" className={navClass} onClick={() => setMobileNavOpen(false)}>
            My Documents
          </NavLink>

          <div className={styles.navLabel}>Account</div>
          <NavLink to="/billing" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Billing
          </NavLink>
          <NavLink to="/credits" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Credits
          </NavLink>
          <NavLink to="/pricing" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Pricing
          </NavLink>

          <div className={styles.navLabel}>Settings</div>
          <NavLink to="/notifications" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Notifications{unreadCount > 0 ? ` (${unreadCount})` : ""}
          </NavLink>
          <NavLink to="/support" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Help &amp; Support
          </NavLink>
          <NavLink to="/security" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Security
          </NavLink>
          <NavLink to="/privacy" className={navClass} onClick={() => setMobileNavOpen(false)}>
            Privacy
          </NavLink>
        </nav>
      </aside>

      <div className={styles.mainWrap}>
        <header className={styles.topbar}>
          <div className={styles.topbarLeft}>
            <button
              type="button"
              className={styles.menuButton}
              aria-expanded={mobileNavOpen}
              aria-label="Toggle navigation menu"
              onClick={() => setMobileNavOpen(!mobileNavOpen)}
            >
              Menu
            </button>
            <span style={{ fontSize: "14px", fontWeight: 600 }}>{title}</span>
          </div>

          <div className={styles.topbarRight}>
            <Link to="/credits" className={styles.creditPill}>
              Credits ({credits})
            </Link>
            <button
              type="button"
              className={styles.ghostBtn}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              onClick={toggleTheme}
            >
              {theme === "light" ? "Dark" : "Light"}
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              disabled={logoutMutation.isPending}
              onClick={() => logoutMutation.mutate()}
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
