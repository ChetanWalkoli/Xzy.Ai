import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { loginSchema } from "@xzy/validation";
import { ApiClientError } from "../../../lib/api-client";
import { useAuthUiStore } from "../../../stores/auth.store";
import { authApi } from "../auth.api";
import { AuthSplitLayout, PasswordVisibilityButton } from "../AuthSplitLayout";
import styles from "../AuthSplitLayout.module.scss";

export function LoginPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const sessionNotice = useAuthUiStore((s) => s.sessionNotice);
  const setSessionNotice = useAuthUiStore((s) => s.setSessionNotice);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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
    <AuthSplitLayout
      variant="login"
      mobileNote={{ text: "Clearer prose, original meaning kept.", meta: "1 cr / 100w" }}
    >
      <h1 className={styles.heading}>Welcome back</h1>
      <p className={styles.subheading}>Sign in to continue refining your writing.</p>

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
            className={`${styles.input} ${fieldErrors.email ? styles.inputInvalid : ""}`}
            placeholder="name@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? "login-email-error" : undefined}
            required
          />
          {fieldErrors.email && (
            <p id="login-email-error" className={styles.errorText} role="alert">
              {fieldErrors.email}
            </p>
          )}
        </div>

        <div className={styles.field}>
          <div className={styles.labelRow}>
            <label htmlFor="login-password" className={styles.label}>
              Password
            </label>
            <Link to="/forgot-password" className={styles.forgotLink}>
              Forgot password?
            </Link>
          </div>
          <div className={styles.inputWrap}>
            <input
              id="login-password"
              type={showPassword ? "text" : "password"}
              className={`${styles.input} ${styles.inputWithIcon} ${
                fieldErrors.password ? styles.inputInvalid : ""
              }`}
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={fieldErrors.password ? "login-password-error" : undefined}
              required
            />
            <PasswordVisibilityButton
              visible={showPassword}
              onToggle={() => setShowPassword((prev) => !prev)}
            />
          </div>
          {fieldErrors.password && (
            <p id="login-password-error" className={styles.errorText} role="alert">
              {fieldErrors.password}
            </p>
          )}
        </div>

        <button type="submit" className={styles.primaryBtn} disabled={mutation.isPending}>
          {mutation.isPending ? "Signing in..." : "Sign in"}
        </button>
      </form>

      <div className={styles.switchRow}>
        <span>New to xzy.ai?</span>
        <Link to="/register">Create an account</Link>
      </div>
    </AuthSplitLayout>
  );
}
