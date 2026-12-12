import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DashboardLayout } from "../../components/DashboardLayout";
import { notificationsApi } from "./notifications.api";
import styles from "../dashboard/DashboardPages.module.scss";

export function NotificationsPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);

  const listQuery = useQuery({
    queryKey: ["notifications", "list", page, unreadOnly],
    queryFn: () => notificationsApi.list({ page, limit: 20, unreadOnly })
  });

  const markReadMutation = useMutation({
    mutationFn: notificationsApi.markRead,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["notifications"] });
    }
  });

  const markAllMutation = useMutation({
    mutationFn: notificationsApi.markAllRead,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["notifications"] });
    }
  });

  const notifications = listQuery.data?.notifications ?? [];
  const unreadCount = listQuery.data?.unreadCount ?? 0;
  const pagination = listQuery.data?.pagination ?? { page: 1, limit: 20, total: 0, totalPages: 1 };

  return (
    <DashboardLayout title="Notifications">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>Notifications</h1>
            <p className={styles.subtitle}>
              {unreadCount} unread notification{unreadCount === 1 ? "" : "s"}.{" "}
              <Link to="/security" className={styles.sectionLink}>
                Manage preferences
              </Link>
            </p>
          </div>
          <div className={styles.actionsRow}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => {
                setPage(1);
                setUnreadOnly((v) => !v);
              }}
            >
              {unreadOnly ? "Show all" : "Unread only"}
            </button>
            <button
              type="button"
              className={styles.primaryButton}
              disabled={unreadCount === 0 || markAllMutation.isPending}
              onClick={() => markAllMutation.mutate()}
            >
              Mark all as read
            </button>
          </div>
        </div>

        <section className={styles.panel}>
          {listQuery.isLoading ? (
            <div className={styles.skeleton} />
          ) : listQuery.isError ? (
            <div className={styles.errorBanner} role="alert">
              <span>Could not load notifications.</span>
            </div>
          ) : notifications.length === 0 ? (
            <p className={styles.emptyState}>
              {unreadOnly ? "No unread notifications." : "You have no notifications yet."}
            </p>
          ) : (
            <>
              <div className={styles.list}>
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`${styles.listRow} ${!n.isRead ? styles.listRowUnread : ""}`}
                  >
                    <div>
                      <div className={styles.rowTitle}>
                        {n.title}{" "}
                        {!n.isRead && (
                          <span className={`${styles.badge} ${styles.badgeSuccess}`}>Unread</span>
                        )}
                      </div>
                      <div className={styles.subtitle}>{n.message}</div>
                      <div className={styles.kpiMeta}>
                        {new Date(n.createdAt).toLocaleString()}
                        {n.actionUrl ? (
                          <>
                            {" · "}
                            <Link to={n.actionUrl} className={styles.sectionLink}>
                              Open
                            </Link>
                          </>
                        ) : null}
                      </div>
                    </div>
                    {!n.isRead && (
                      <button
                        type="button"
                        className={`${styles.secondaryButton} ${styles.compactButton}`}
                        disabled={markReadMutation.isPending}
                        onClick={() => markReadMutation.mutate(n.id)}
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className={styles.pagination}>
                <span>
                  Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
                </span>
                <div className={styles.actionsRow}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={page >= pagination.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </DashboardLayout>
  );
}
