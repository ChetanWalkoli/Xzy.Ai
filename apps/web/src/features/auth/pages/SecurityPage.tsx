import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { changePasswordSchema } from "@xzy/validation";
import { DashboardLayout } from "../../../components/DashboardLayout";
import { ApiClientError } from "../../../lib/api-client";
import { dashboardApi } from "../../dashboard/dashboard.api";
import { notificationsApi } from "../../notifications/notifications.api";
import { authApi } from "../auth.api";
import styles from "../AuthLayout.module.scss";

export function SecurityPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [profileName, setProfileName] = useState("");
  const [profileSaved, setProfileSaved] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});
  const [pwSuccess, setPwSuccess] = useState(false);
  const [prefSaved, setPrefSaved] = useState(false);

  const meQuery = useQuery({ queryKey: ["auth", "me"], queryFn: authApi.me });
  const sessionsQuery = useQuery({ queryKey: ["auth", "sessions"], queryFn: authApi.listSessions });
  const prefsQuery = useQuery({
    queryKey: ["notifications", "preferences"],
    queryFn: notificationsApi.getPreferences
  });

  const prefsMutation = useMutation({
    mutationFn: notificationsApi.updatePreferences,
    onMutate: (patch) => {
      void queryClient.cancelQueries({ queryKey: ["notifications", "preferences"] });
      const prev = queryClient.getQueryData(["notifications", "preferences"]);
      if (prev && typeof prev === "object") {
        queryClient.setQueryData(["notifications", "preferences"], { ...prev, ...patch });
      }
      return { prev };
    },
    onError: (_err, _patch, context) => {
      if (context?.prev) {
        queryClient.setQueryData(["notifications", "preferences"], context.prev);
      }
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(["notifications", "preferences"], updated);
      setPrefSaved(true);
    }
  });

  useEffect(() => {
    if (meQuery.data?.user.name) {
      setProfileName(meQuery.data.user.name);
    }
  }, [meQuery.data?.user.name]);

  const resendMutation = useMutation({ mutationFn: authApi.resendVerification });

  const profileMutation = useMutation({
    mutationFn: (name: string) => dashboardApi.updateProfile(name),
    onSuccess: async () => {
      setProfileSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
    }
  });

  const logoutAllMutation = useMutation({
    mutationFn: authApi.logoutAll,
    onSuccess: async () => {
      queryClient.clear();
      navigate("/login", { replace: true });
    }
  });

  const revokeMutation = useMutation({
    mutationFn: authApi.revokeSession,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["auth", "sessions"] });
      await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
    }
  });

  const changePwMutation = useMutation({
    mutationFn: authApi.changePassword,
    onSuccess: async () => {
      setPwSuccess(true);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      await queryClient.invalidateQueries({ queryKey: ["auth", "sessions"] });
    }
  });

  function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setPwSuccess(false);
    setPwErrors({});
    const parsed = changePasswordSchema.safeParse({
      currentPassword,
      newPassword,
      confirmPassword
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!next[key]) next[key] = issue.message;
      }
      setPwErrors(next);
      return;
    }
    changePwMutation.mutate(parsed.data);
  }

  const user = meQuery.data?.user;

  return (
    <DashboardLayout title="Account, Profile & Security">
      <div className={styles.wideCard} style={{ padding: 0 }}>
        <section className={styles.panel}>
          <h1 className={styles.title}>Account &amp; Security</h1>
          <p className={styles.subtitle}>
            Signed in as <strong>{user?.name}</strong> ({user?.email}) · Role:{" "}
            <span className={styles.mono}>{user?.role}</span>
            {user?.role === "admin" && (
              <>
                {" · "}
                <Link to="/admin/mfa" className={styles.link}>
                  Admin MFA
                </Link>
              </>
            )}
          </p>

          <form
            style={{ display: "flex", gap: "8px", marginBottom: "16px", flexWrap: "wrap", alignItems: "flex-end" }}
            onSubmit={(e) => {
              e.preventDefault();
              setProfileSaved(false);
              if (profileName.trim().length >= 2) {
                profileMutation.mutate(profileName.trim());
              }
            }}
          >
            <div style={{ flex: 1, minWidth: "220px" }}>
              <label className={styles.label} htmlFor="profile-name">
                Display name
              </label>
              <input
                id="profile-name"
                className={styles.input}
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className={styles.secondaryButton}
              style={{ width: "auto", padding: "0 14px", height: "40px" }}
              disabled={profileMutation.isPending}
            >
              {profileMutation.isPending ? "Saving..." : "Save profile"}
            </button>
          </form>
          {profileSaved && (
            <div className={styles.alertSuccess} role="status" style={{ marginBottom: "12px" }}>
              Profile updated.
            </div>
          )}
          {profileMutation.isError && (
            <div className={styles.alertError} role="alert" style={{ marginBottom: "12px" }}>
              {profileMutation.error instanceof Error
                ? profileMutation.error.message
                : "Could not update profile."}
            </div>
          )}

          {user && !user.emailVerified && (
            <div className={styles.alertError} role="status">
              Your email is not verified yet.{" "}
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => resendMutation.mutate()}
                disabled={resendMutation.isPending}
              >
                {resendMutation.isPending ? "Sending..." : "Resend verification email"}
              </button>
              {resendMutation.isSuccess && <span> Verification email queued.</span>}
            </div>
          )}

          {user?.emailVerified && (
            <div className={styles.alertSuccess}>Email address verified.</div>
          )}
        </section>

        <section className={styles.panel}>
          <h2 className={styles.title}>Notification preferences</h2>
          <p className={styles.subtitle}>
            Control optional product/billing notifications. Security alerts remain enabled.
          </p>
          {prefsQuery.data && (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "8px" }}>
              <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "14px" }}>
                <input
                  type="checkbox"
                  checked={prefsQuery.data.inAppAll}
                  onChange={(e) => {
                    setPrefSaved(false);
                    prefsMutation.mutate({ inAppAll: e.target.checked });
                  }}
                />
                In-app notifications
              </label>
              <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "14px" }}>
                <input
                  type="checkbox"
                  checked={prefsQuery.data.emailBilling}
                  onChange={(e) => {
                    setPrefSaved(false);
                    prefsMutation.mutate({ emailBilling: e.target.checked });
                  }}
                />
                Billing &amp; plan expiry emails
              </label>
              <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "14px" }}>
                <input
                  type="checkbox"
                  checked={prefsQuery.data.emailProduct}
                  onChange={(e) => {
                    setPrefSaved(false);
                    prefsMutation.mutate({ emailProduct: e.target.checked });
                  }}
                />
                Product, credit &amp; support reply emails
              </label>
              {prefSaved && (
                <div className={styles.alertSuccess} role="status">
                  Preferences saved.
                </div>
              )}
            </div>
          )}
        </section>

        <section className={styles.panel}>
          <h2 className={styles.title}>Change password</h2>
          <p className={styles.subtitle}>
            Updating your password rotates this session and signs out all other devices.
          </p>

          <form className={styles.form} onSubmit={handleChangePassword} noValidate>
            {pwSuccess && (
              <div className={styles.alertSuccess} role="status">
                Password updated. Other sessions have been signed out.
              </div>
            )}
            {changePwMutation.isError && (
              <div className={styles.alertError} role="alert">
                {changePwMutation.error instanceof ApiClientError
                  ? changePwMutation.error.message
                  : "Failed to change password."}
              </div>
            )}

            <div className={styles.field}>
              <label htmlFor="chpw-current" className={styles.label}>
                Current password
              </label>
              <input
                id="chpw-current"
                type="password"
                className={styles.input}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
              {pwErrors.currentPassword && (
                <p className={styles.errorText}>{pwErrors.currentPassword}</p>
              )}
            </div>

            <div className={styles.field}>
              <label htmlFor="chpw-new" className={styles.label}>
                New password (min 10 characters)
              </label>
              <input
                id="chpw-new"
                type="password"
                className={styles.input}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
              {pwErrors.newPassword && <p className={styles.errorText}>{pwErrors.newPassword}</p>}
            </div>

            <div className={styles.field}>
              <label htmlFor="chpw-confirm" className={styles.label}>
                Confirm new password
              </label>
              <input
                id="chpw-confirm"
                type="password"
                className={styles.input}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
              {pwErrors.confirmPassword && (
                <p className={styles.errorText}>{pwErrors.confirmPassword}</p>
              )}
            </div>

            <div>
              <button type="submit" className={styles.button} disabled={changePwMutation.isPending}>
                {changePwMutation.isPending ? "Updating..." : "Update password"}
              </button>
            </div>
          </form>
        </section>

        <section className={styles.panel}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <h2 className={styles.title}>Active sessions</h2>
              <p className={styles.subtitle}>Manage devices currently signed into your account.</p>
            </div>
            <button
              type="button"
              className={styles.dangerButton}
              onClick={() => logoutAllMutation.mutate()}
              disabled={logoutAllMutation.isPending}
            >
              Sign out all devices
            </button>
          </div>

          {sessionsQuery.isLoading && <p className={styles.subtitle}>Loading sessions...</p>}
          {sessionsQuery.data?.sessions.map((session) => (
            <div key={session.id} className={styles.sessionItem}>
              <div>
                <strong>{session.deviceLabel ?? "Browser session"}</strong>{" "}
                {session.isCurrent && <span className={styles.mono}>(current)</span>}
                <div className={styles.subtitle} style={{ margin: "4px 0 0" }}>
                  IP: <span className={styles.mono}>{session.ipAddress}</span> · Last active:{" "}
                  {new Date(session.lastActiveAt).toLocaleString()}
                </div>
              </div>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => revokeMutation.mutate(session.id)}
                disabled={revokeMutation.isPending}
              >
                Revoke
              </button>
            </div>
          ))}
        </section>
      </div>
    </DashboardLayout>
  );
}
