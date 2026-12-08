import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { registerSchema } from "@xzy/validation";
import { ApiClientError } from "../../../lib/api-client";
import { authApi } from "../auth.api";
import { AuthCardLayout } from "../AuthLayout";
import styles from "../AuthLayout.module.scss";

export function RegisterPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: authApi.register,
    onSuccess: (data) => {
      setRegisteredEmail(data.user.email);
    }
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFieldErrors({});
    const parsed = registerSchema.safeParse({
      name,
      email,
      password,
      confirmPassword,
      acceptTerms
    });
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
      <h1 className={styles.title}>Create your account</h1>
      <p className={styles.subtitle}>Start with xzy.ai using your email address.</p>

      {registeredEmail ? (
        <div className={styles.alertSuccess} role="status">
          Account created for <strong>{registeredEmail}</strong>. Check your inbox for the
          verification link, then <Link to="/login">sign in</Link>.
        </div>
      ) : (
        <form className={styles.form} onSubmit={handleSubmit} noValidate>
          {mutation.isError && (
            <div className={styles.alertError} role="alert">
              {mutation.error instanceof ApiClientError
                ? mutation.error.message
                : "Registration failed."}
            </div>
          )}

          <div className={styles.field}>
            <label htmlFor="reg-name" className={styles.label}>
              Full name
            </label>
            <input
              id="reg-name"
              type="text"
              className={styles.input}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              required
            />
            {fieldErrors.name && <p className={styles.errorText}>{fieldErrors.name}</p>}
          </div>

          <div className={styles.field}>
            <label htmlFor="reg-email" className={styles.label}>
              Email
            </label>
            <input
              id="reg-email"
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
            <label htmlFor="reg-password" className={styles.label}>
              Password (min 10 characters)
            </label>
            <input
              id="reg-password"
              type="password"
              className={styles.input}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
            {fieldErrors.password && <p className={styles.errorText}>{fieldErrors.password}</p>}
          </div>

          <div className={styles.field}>
            <label htmlFor="reg-confirm" className={styles.label}>
              Confirm password
            </label>
            <input
              id="reg-confirm"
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

          <label className={styles.checkboxRow}>
            <input
              type="checkbox"
              checked={acceptTerms}
              onChange={(e) => setAcceptTerms(e.target.checked)}
            />
            <span>I accept the Terms of Service and Privacy Policy.</span>
          </label>
          {fieldErrors.acceptTerms && <p className={styles.errorText}>{fieldErrors.acceptTerms}</p>}

          <button type="submit" className={styles.button} disabled={mutation.isPending}>
            {mutation.isPending ? "Creating account..." : "Create account"}
          </button>
        </form>
      )}

      <div className={styles.footerLinks}>
        <span>Already have an account?</span>
        <Link to="/login">Sign in</Link>
      </div>
    </AuthCardLayout>
  );
}
