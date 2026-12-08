import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { resetPasswordSchema } from "@xzy/validation";
import { ApiClientError } from "../../../lib/api-client";
import { authApi } from "../auth.api";
import { AuthCardLayout } from "../AuthLayout";
import styles from "../AuthLayout.module.scss";

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const [token, setToken] = useState(searchParams.get("token") ?? "");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);

  const mutation = useMutation({
    mutationFn: authApi.resetPassword,
    onSuccess: () => setDone(true)
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFieldErrors({});
    const parsed = resetPasswordSchema.safeParse({ token, newPassword, confirmPassword });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!next[key]) next[key] = issue.message;
      }
      setFieldErrors(next);
      return;
    }
    mutation.mutate(parsed.data);
  }

  return (
    <AuthCardLayout>
      <h1 className={styles.title}>Reset password</h1>
      <p className={styles.subtitle}>Choose a new password for your account.</p>

      {done ? (
        <div className={styles.alertSuccess} role="status">
          Password updated and all active sessions signed out. <Link to="/login">Sign in</Link>
        </div>
      ) : (
        <form className={styles.form} onSubmit={handleSubmit} noValidate>
          {mutation.isError && (
            <div className={styles.alertError} role="alert">
              {mutation.error instanceof ApiClientError
                ? mutation.error.message
                : "Password reset failed."}
            </div>
          )}

          {!searchParams.get("token") && (
            <div className={styles.field}>
              <label htmlFor="reset-token" className={styles.label}>
                Reset token
              </label>
              <input
                id="reset-token"
                type="text"
                className={styles.input}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                required
              />
              {fieldErrors.token && <p className={styles.errorText}>{fieldErrors.token}</p>}
            </div>
          )}

          <div className={styles.field}>
            <label htmlFor="reset-new-pw" className={styles.label}>
              New password (min 10 characters)
            </label>
            <input
              id="reset-new-pw"
              type="password"
              className={styles.input}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
            {fieldErrors.newPassword && (
              <p className={styles.errorText}>{fieldErrors.newPassword}</p>
            )}
          </div>

          <div className={styles.field}>
            <label htmlFor="reset-confirm-pw" className={styles.label}>
              Confirm new password
            </label>
            <input
              id="reset-confirm-pw"
              type="password"
              className={styles.input}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
            {fieldErrors.confirmPassword && (
              <p className={styles.errorText}>{fieldErrors.confirmPassword}</p>
            )}
          </div>

          <button type="submit" className={styles.button} disabled={mutation.isPending}>
            {mutation.isPending ? "Updating..." : "Reset password"}
          </button>
        </form>
      )}
    </AuthCardLayout>
  );
}
