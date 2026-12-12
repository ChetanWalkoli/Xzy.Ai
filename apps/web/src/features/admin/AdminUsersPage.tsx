import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AdminUserListItemDto, UserStatus } from "@xzy/shared-types";
import { AdminLayout } from "../../components/AdminLayout";
import { ApiClientError } from "../../lib/api-client";
import { adminApi } from "./admin.api";
import styles from "../dashboard/DashboardPages.module.scss";

export function AdminUsersPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | UserStatus>("");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  const [statusModalUser, setStatusModalUser] = useState<AdminUserListItemDto | null>(null);
  const [statusReason, setStatusReason] = useState("");
  const [creditModalUser, setCreditModalUser] = useState<AdminUserListItemDto | null>(null);
  const [creditBucket, setCreditBucket] = useState<"plan" | "promo">("promo");
  const [creditAmount, setCreditAmount] = useState("50");
  const [creditReason, setCreditReason] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const usersQuery = useQuery({
    queryKey: ["admin", "users", page, search, statusFilter],
    queryFn: () =>
      adminApi.listUsers({
        page,
        limit: 15,
        search: search || undefined,
        status: statusFilter || undefined
      })
  });

  const detailQuery = useQuery({
    queryKey: ["admin", "user", selectedUserId],
    queryFn: () => adminApi.getUserDetail(selectedUserId!),
    enabled: Boolean(selectedUserId)
  });

  const statusMutation = useMutation({
    mutationFn: ({
      userId,
      status,
      reason
    }: {
      userId: string;
      status: "active" | "suspended";
      reason: string;
    }) => adminApi.updateUserStatus(userId, { status, reason }),
    onSuccess: async (updated) => {
      setStatusModalUser(null);
      setStatusReason("");
      setFeedback(`User ${updated.email ?? updated.id} is now ${updated.status}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "users"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "user", updated.id] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "overview"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "auditLogs"] })
      ]);
    }
  });

  const adjustMutation = useMutation({
    mutationFn: (payload: {
      userId: string;
      bucket: "plan" | "promo";
      amount: number;
      reason: string;
    }) =>
      adminApi.adjustCredits({
        ...payload,
        idempotencyKey: `admin-ui-${payload.userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      }),
    onSuccess: async () => {
      const targetId = creditModalUser?.id;
      setCreditModalUser(null);
      setCreditReason("");
      setFeedback("Credit adjustment recorded and audited.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "users"] }),
        targetId
          ? queryClient.invalidateQueries({ queryKey: ["admin", "user", targetId] })
          : Promise.resolve(),
        queryClient.invalidateQueries({ queryKey: ["admin", "overview"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "auditLogs"] })
      ]);
    }
  });

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput);
  }

  const users = usersQuery.data?.users ?? [];
  const pagination = usersQuery.data?.pagination ?? { page: 1, limit: 15, total: 0, totalPages: 1 };

  return (
    <AdminLayout title="Users & Credit Adjustments">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>User Management</h1>
            <p className={styles.subtitle}>
              Search users, inspect account details, suspend/reactivate accounts, and adjust
              credits.
            </p>
          </div>
          <form className={styles.toolbar} onSubmit={handleSearch}>
            <input
              type="search"
              className={styles.input}
              placeholder="Search name or email..."
              aria-label="Search users"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            <select
              aria-label="Filter by status"
              className={styles.input}
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value as "" | UserStatus);
              }}
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="pending_deletion">Pending deletion</option>
              <option value="anonymized">Anonymized</option>
            </select>
            <button type="submit" className={styles.secondaryButton}>
              Search
            </button>
          </form>
        </div>

        {feedback && (
          <div className={styles.successBanner} role="status">
            <span>{feedback}</span>
          </div>
        )}

        <section className={styles.panel}>
          {usersQuery.isLoading ? (
            <div className={styles.skeleton} />
          ) : usersQuery.isError ? (
            <div className={styles.errorBanner} role="alert">
              <span>Could not load users.</span>
            </div>
          ) : users.length === 0 ? (
            <p className={styles.emptyState}>No matching users found.</p>
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Role / Status</th>
                      <th>Active Plan</th>
                      <th>Credits</th>
                      <th>Created</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <div className={styles.rowTitle}>{u.name}</div>
                          <div className={styles.kpiMeta}>{u.email ?? "Anonymized"}</div>
                        </td>
                        <td>
                          <span className={styles.badge}>{u.role}</span>{" "}
                          <span
                            className={`${styles.badge} ${
                              u.status === "active"
                                ? styles.badgeSuccess
                                : u.status === "suspended"
                                  ? styles.badgeError
                                  : ""
                            }`}
                          >
                            {u.status}
                          </span>
                          {u.role === "admin" && (
                            <span className={styles.kpiMeta}>
                              {" "}
                              ({u.mfaEnabled ? "MFA on" : "MFA off"})
                            </span>
                          )}
                        </td>
                        <td>{u.activePlanName ?? "None"}</td>
                        <td className={styles.mono}>{u.availableCredits.toLocaleString()}</td>
                        <td>{new Date(u.createdAt).toLocaleDateString()}</td>
                        <td>
                          <div className={styles.actionsRow}>
                            <button
                              type="button"
                              className={`${styles.secondaryButton} ${styles.compactButton}`}
                              onClick={() => setSelectedUserId(u.id)}
                            >
                              Inspect
                            </button>
                            <button
                              type="button"
                              className={`${styles.secondaryButton} ${styles.compactButton}`}
                              onClick={() => {
                                setCreditModalUser(u);
                                setCreditAmount("50");
                                setCreditReason("");
                              }}
                            >
                              Adjust Credits
                            </button>
                            {(u.status === "active" || u.status === "suspended") && (
                              <button
                                type="button"
                                className={`${
                                  u.status === "active"
                                    ? styles.dangerOutlineButton
                                    : styles.secondaryButton
                                } ${styles.compactButton}`}
                                onClick={() => {
                                  setStatusModalUser(u);
                                  setStatusReason("");
                                }}
                              >
                                {u.status === "active" ? "Suspend" : "Reactivate"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className={styles.pagination}>
                <span>
                  Page {pagination.page} of {pagination.totalPages} ({pagination.total} users)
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

        {selectedUserId && (
          <section className={styles.panel} aria-label="Selected user detail">
            <div className={styles.panelHeader}>
              <h2 className={styles.panelTitle}>User Detail</h2>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setSelectedUserId(null)}
              >
                Close
              </button>
            </div>
            {detailQuery.isLoading ? (
              <div className={styles.skeleton} />
            ) : detailQuery.data ? (
              <div className={styles.twoCol}>
                <div className={styles.list}>
                  <div className={styles.listRow}>
                    <span>Email / Status</span>
                    <strong>
                      {detailQuery.data.user.email ?? "N/A"} ({detailQuery.data.user.status})
                    </strong>
                  </div>
                  <div className={styles.listRow}>
                    <span>Active Sessions</span>
                    <strong className={styles.mono}>{detailQuery.data.activeSessionsCount}</strong>
                  </div>
                  <div className={styles.listRow}>
                    <span>Wallet (Plan / Promo / Reserved)</span>
                    <strong className={styles.mono}>
                      {detailQuery.data.wallet
                        ? `${detailQuery.data.wallet.planCredits} / ${detailQuery.data.wallet.promoCredits} / ${detailQuery.data.wallet.reservedCredits}`
                        : "No wallet"}
                    </strong>
                  </div>
                  <div className={styles.listRow}>
                    <span>Active Plan</span>
                    <strong>
                      {detailQuery.data.activePlan
                        ? `${detailQuery.data.activePlan.planName} (${detailQuery.data.activePlan.status})`
                        : "None"}
                    </strong>
                  </div>
                </div>
                <div className={styles.list}>
                  <div className={styles.listRow}>
                    <span>Recent Payments</span>
                    <strong className={styles.mono}>{detailQuery.data.recentPayments.length}</strong>
                  </div>
                  <div className={styles.listRow}>
                    <span>Recent Jobs</span>
                    <strong className={styles.mono}>{detailQuery.data.recentJobs.length}</strong>
                  </div>
                </div>
              </div>
            ) : null}
          </section>
        )}
      </div>

      {statusModalUser && (
        <div className={styles.modalBackdrop} role="presentation">
          <div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="status-modal-title"
          >
            <h2
              id="status-modal-title"
              className={
                statusModalUser.status === "active" ? styles.panelTitleDanger : styles.panelTitle
              }
            >
              {statusModalUser.status === "active" ? "Suspend User" : "Reactivate User"}
            </h2>
            <p className={styles.subtitle}>
              Target: <strong>{statusModalUser.email ?? statusModalUser.id}</strong>.{" "}
              {statusModalUser.status === "active"
                ? "Suspending revokes all active sessions immediately."
                : "Reactivating allows the user to sign in again."}
            </p>
            <div className={styles.formStack}>
              <label className={styles.fieldLabel}>
                Audit reason (required, min 3 chars)
                <input
                  className={`${styles.input} ${styles.fullInput}`}
                  value={statusReason}
                  onChange={(e) => setStatusReason(e.target.value)}
                  placeholder="Reason for status change..."
                />
              </label>
              {statusMutation.isError && (
                <div className={styles.errorBanner} role="alert">
                  {statusMutation.error instanceof ApiClientError
                    ? statusMutation.error.message
                    : "Failed to update user status."}
                </div>
              )}
            </div>
            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setStatusModalUser(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={
                  statusModalUser.status === "active" ? styles.dangerButton : styles.primaryButton
                }
                disabled={statusReason.trim().length < 3 || statusMutation.isPending}
                onClick={() =>
                  statusMutation.mutate({
                    userId: statusModalUser.id,
                    status: statusModalUser.status === "active" ? "suspended" : "active",
                    reason: statusReason.trim()
                  })
                }
              >
                {statusMutation.isPending
                  ? "Saving..."
                  : statusModalUser.status === "active"
                    ? "Confirm Suspend"
                    : "Confirm Reactivate"}
              </button>
            </div>
          </div>
        </div>
      )}

      {creditModalUser && (
        <div className={styles.modalBackdrop} role="presentation">
          <div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="credit-modal-title"
          >
            <h2 id="credit-modal-title" className={styles.panelTitle}>
              Adjust Credits
            </h2>
            <p className={styles.subtitle}>
              User: <strong>{creditModalUser.email ?? creditModalUser.id}</strong>
            </p>
            <div className={styles.formStack}>
              <label className={styles.fieldLabel}>
                Bucket
                <select
                  className={`${styles.input} ${styles.fullInput}`}
                  value={creditBucket}
                  onChange={(e) => setCreditBucket(e.target.value as "plan" | "promo")}
                >
                  <option value="promo">Promo credits</option>
                  <option value="plan">Plan credits</option>
                </select>
              </label>
              <label className={styles.fieldLabel}>
                Amount (integer, positive or negative)
                <input
                  type="number"
                  className={`${styles.input} ${styles.fullInput}`}
                  value={creditAmount}
                  onChange={(e) => setCreditAmount(e.target.value)}
                />
              </label>
              <label className={styles.fieldLabel}>
                Audit reason (required, min 3 chars)
                <input
                  className={`${styles.input} ${styles.fullInput}`}
                  value={creditReason}
                  onChange={(e) => setCreditReason(e.target.value)}
                  placeholder="Reason for adjustment..."
                />
              </label>
              {adjustMutation.isError && (
                <div className={styles.errorBanner} role="alert">
                  {adjustMutation.error instanceof ApiClientError
                    ? adjustMutation.error.message
                    : "Failed to adjust credits."}
                </div>
              )}
            </div>
            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setCreditModalUser(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.primaryButton}
                disabled={
                  creditReason.trim().length < 3 ||
                  !Number.isInteger(Number(creditAmount)) ||
                  Number(creditAmount) === 0 ||
                  adjustMutation.isPending
                }
                onClick={() =>
                  adjustMutation.mutate({
                    userId: creditModalUser.id,
                    bucket: creditBucket,
                    amount: Number(creditAmount),
                    reason: creditReason.trim()
                  })
                }
              >
                {adjustMutation.isPending ? "Applying..." : "Confirm Adjustment"}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
