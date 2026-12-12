import { useEffect, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authApi } from "../features/auth/auth.api";
import { billingApi } from "../features/billing/billing.api";
import { notificationsApi } from "../features/notifications/notifications.api";
import { useUiStore } from "../stores/ui.store";
import { Icon } from "./ui/Icon";
import { ToastViewport } from "./ui/ToastViewport";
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

  const closeNav = () => setMobileNavOpen(false);

  return (
    <div className={styles.shell}>
      {mobileNavOpen && (
        <div className={styles.backdrop} aria-hidden="true" onClick={closeNav} />
      )}

      <aside
        className={`${styles.sidebar} ${mobileNavOpen ? styles.sidebarOpen : ""}`}
        aria-label="Dashboard navigation"
      >
        <div className={styles.brandRow}>
          <Link to="/dashboard" className={styles.brand} onClick={closeNav}>
            <span className={styles.brandMark} aria-hidden="true" />
            <span>xzy.ai</span>
          </Link>
          <button
            type="button"
            className={styles.mobileCloseButton}
            aria-label="Close navigation menu"
            onClick={closeNav}
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <nav className={styles.navGroup} aria-label="Workspace">
          <div className={styles.navLabel}>Workspace</div>
          <NavLink to="/dashboard" className={navClass} onClick={closeNav}>
            <Icon name="overview" />
            <span>Overview</span>
          </NavLink>
          <NavLink to="/humanizer" end className={navClass} onClick={closeNav}>
            <Icon name="pen" />
            <span>Humanizer</span>
          </NavLink>
          <NavLink to="/humanizer/history" className={navClass} onClick={closeNav}>
            <Icon name="history" />
            <span>History</span>
          </NavLink>
          <NavLink to="/documents" className={navClass} onClick={closeNav}>
            <Icon name="documents" />
            <span>My Documents</span>
          </NavLink>

          <div className={styles.navLabel}>Account</div>
          <NavLink to="/billing" className={navClass} onClick={closeNav}>
            <Icon name="billing" />
            <span>Billing</span>
          </NavLink>
          <NavLink to="/credits" className={navClass} onClick={closeNav}>
            <Icon name="credits" />
            <span>Credits</span>
          </NavLink>
          <NavLink to="/pricing" className={navClass} onClick={closeNav}>
            <Icon name="pricing" />
            <span>Pricing</span>
          </NavLink>

          <div className={styles.navLabel}>Settings</div>
          <NavLink to="/notifications" className={navClass} onClick={closeNav}>
            <Icon name="bell" />
            <span>Notifications</span>
            {unreadCount > 0 && <span className={styles.navCount}>({unreadCount})</span>}
          </NavLink>
          <NavLink to="/support" className={navClass} onClick={closeNav}>
            <Icon name="support" />
            <span>Help &amp; Support</span>
          </NavLink>
          <NavLink to="/security" className={navClass} onClick={closeNav}>
            <Icon name="shield" />
            <span>Security</span>
          </NavLink>
          <NavLink to="/privacy" className={navClass} onClick={closeNav}>
            <Icon name="lock" />
            <span>Privacy</span>
          </NavLink>
        </nav>

        <div className={styles.sidebarFooter}>
          <button
            type="button"
            className={styles.ghostBtn}
            onClick={() => {
              closeNav();
              logoutMutation.mutate();
            }}
            disabled={logoutMutation.isPending}
          >
            <Icon name="logout" size={15} />
            <span>Sign out</span>
          </button>
        </div>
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
              <Icon name="menu" size={16} />
              <span className={styles.btnLabelMobileHidden}>Menu</span>
            </button>
            <span className={styles.pageTitle}>{title}</span>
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
              <Icon name={theme === "light" ? "moon" : "sun"} size={15} />
              <span className={styles.btnLabelMobileHidden}>
                {theme === "light" ? "Dark" : "Light"}
              </span>
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              disabled={logoutMutation.isPending}
              onClick={() => logoutMutation.mutate()}
              aria-label="Sign out"
            >
              <Icon name="logout" size={15} />
              <span className={styles.btnLabelMobileHidden}>Sign out</span>
            </button>
          </div>
        </header>

        <main className={styles.content}>{children}</main>
      </div>
      <ToastViewport />
    </div>
  );
}
