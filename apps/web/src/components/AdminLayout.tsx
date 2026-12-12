import { useEffect, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { authApi } from "../features/auth/auth.api";
import { useUiStore } from "../stores/ui.store";
import { Icon } from "./ui/Icon";
import { ToastViewport } from "./ui/ToastViewport";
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

  const closeNav = () => setMobileNavOpen(false);

  return (
    <div className={styles.shell}>
      {mobileNavOpen && (
        <div className={styles.backdrop} aria-hidden="true" onClick={closeNav} />
      )}

      <aside
        className={`${styles.sidebar} ${mobileNavOpen ? styles.sidebarOpen : ""}`}
        aria-label="Admin navigation"
      >
        <div className={styles.brandRow}>
          <div className={styles.brandGroup}>
            <Link to="/admin" className={styles.brand} onClick={closeNav}>
              <span className={styles.brandMark} aria-hidden="true" />
              <span>xzy.ai</span>
            </Link>
            <span className={styles.adminTag}>Admin</span>
          </div>
          <button
            type="button"
            className={styles.mobileCloseButton}
            aria-label="Close navigation menu"
            onClick={closeNav}
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <nav className={styles.navGroup} aria-label="Administration">
          <div className={styles.navLabel}>Operations</div>
          <NavLink to="/admin" end className={navClass} onClick={closeNav}>
            <Icon name="overview" />
            <span>Overview &amp; Analytics</span>
          </NavLink>
          <NavLink to="/admin/users" className={navClass} onClick={closeNav}>
            <Icon name="users" />
            <span>Users &amp; Credits</span>
          </NavLink>
          <NavLink to="/admin/plans" className={navClass} onClick={closeNav}>
            <Icon name="layers" />
            <span>Plans</span>
          </NavLink>
          <NavLink to="/admin/payments" className={navClass} onClick={closeNav}>
            <Icon name="billing" />
            <span>Payments &amp; Webhooks</span>
          </NavLink>
          <NavLink to="/admin/jobs" className={navClass} onClick={closeNav}>
            <Icon name="activity" />
            <span>AI Jobs</span>
          </NavLink>
          <NavLink to="/admin/support" className={navClass} onClick={closeNav}>
            <Icon name="support" />
            <span>Support Queue</span>
          </NavLink>
          <NavLink to="/admin/audit-logs" className={navClass} onClick={closeNav}>
            <Icon name="audit" />
            <span>Audit Logs</span>
          </NavLink>

          <div className={styles.navLabel}>Workspace</div>
          <NavLink to="/dashboard" className={navClass} onClick={closeNav}>
            <Icon name="arrow-left" />
            <span>Back to User App</span>
          </NavLink>
          <NavLink to="/admin/mfa" className={navClass} onClick={closeNav}>
            <Icon name="shield" />
            <span>Admin MFA</span>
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
              <Icon name="menu" size={16} />
            </button>
            <span className={styles.pageTitle}>{title}</span>
          </div>

          <div className={styles.topbarRight}>
            <span className={styles.mfaPill}>
              <span className={styles.mfaDot} aria-hidden="true" />
              Admin MFA Active
            </span>
            <button
              type="button"
              className={styles.iconButton}
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
            >
              <Icon name={theme === "light" ? "moon" : "sun"} size={15} />
              <span className={styles.btnLabelMobileHidden}>
                {theme === "light" ? "Dark" : "Light"}
              </span>
            </button>
            <button
              type="button"
              className={styles.iconButton}
              onClick={() => logoutMutation.mutate()}
              disabled={logoutMutation.isPending}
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
