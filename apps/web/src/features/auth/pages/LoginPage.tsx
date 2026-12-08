import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { loginSchema } from "@xzy/validation";
import { ApiClientError } from "../../../lib/api-client";
import { useAuthUiStore } from "../../../stores/auth.store";
import { authApi } from "../auth.api";
import { AuthCardLayout } from "../AuthLayout";
import styles from "../AuthLayout.module.scss";

export function LoginPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const sessionNotice = useAuthUiStore((s) => s.sessionNotice);
  const setSessionNotice = useAuthUiStore((s) => s.setSessionNotice);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const mutation = useMutation({
    mutationFn: authApi.login,
    onSuccess: async (data) => {
      setSessionNotice(null);
      await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
      if (data.mfaRequired) {
        navigate("/admin/mfa", { replace: true });
      } else {
        navigate("/security", { replace: true });
      }
    }
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFieldErrors({});
    const parsed = loginSchema.safeParse({ email, password });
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
      <h1 className={styles.title}>Sign in to xzy.ai</h1>
      <p className={styles.subtitle}>Enter your email and password to continue.</p>

      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        {sessionNotice && (
          <div className={styles.alertError} role="status">
            {sessionNotice}
          </div>
        )}

        {mutation.isError && (
          <div className={styles.alertError} role="alert">
            {mutation.error instanceof ApiClientError ? mutation.error.message : "Sign in failed."}
          </div>
        )}

        <div className={styles.field}>
          <label htmlFor="login-email" className={styles.label}>
            Email
          </label>
          <input
            id="login-email"
            type="email"
            className={styles.input}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
          {fieldErrors.email && <p className={styles.errorText}>{fieldErrors.email}</p>}
        </div>

        <div className={styles.field}>
          <label htmlFor="login-password" className={styles.label}>
            Password
          </label>
          <input
            id="login-password"
            type="password"
            className={styles.input}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
          {fieldErrors.password && <p className={styles.errorText}>{fieldErrors.password}</p>}
        </div>

        <button type="submit" className={styles.button} disabled={mutation.isPending}>
          {mutation.isPending ? "Signing in..." : "Sign in"}
        </button>
      </form>

      <div className={styles.footerLinks}>
        <Link to="/forgot-password">Forgot password?</Link>
        <Link to="/register">Create account</Link>
      </div>
    </AuthCardLayout>
  );
}
