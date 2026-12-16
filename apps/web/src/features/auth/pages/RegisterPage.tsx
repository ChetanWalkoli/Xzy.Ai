import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { registerSchema } from "@xzy/validation";
import { ApiClientError } from "../../../lib/api-client";
import { authApi } from "../auth.api";
import { AuthSplitLayout, PasswordVisibilityButton } from "../AuthSplitLayout";
import styles from "../AuthSplitLayout.module.scss";

function getPasswordStrengthLevel(pw: string): 0 | 1 | 2 | 3 {
  if (pw.length === 0) return 0;
  if (pw.length < 10) return 1;
  const hasMixed = /[a-z]/.test(pw) && /[A-Z]/.test(pw);
  const hasNumOrSym = /[^a-zA-Z]/.test(pw);
  if (pw.length >= 12 && hasMixed && hasNumOrSym) return 3;
  return 2;
}

export function RegisterPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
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

  const strength = getPasswordStrengthLevel(password);

  return (
    <AuthSplitLayout variant="register">
      <h1 className={styles.heading}>Create your account</h1>
      <p className={styles.subheading}>Start making every sentence sound more natural.</p>

      {registeredEmail ? (
        <div className={styles.alertSuccess} role="status">
          Account created for <strong>{registeredEmail}</strong>. Check your inbox for the
          verification link, then <Link to="/login">sign in</Link>.
        </div>
      ) : (
        <form
          className={`${styles.form} ${styles.formCompact}`}
          onSubmit={handleSubmit}
          noValidate
        >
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
              className={`${styles.input} ${fieldErrors.name ? styles.inputInvalid : ""}`}
              placeholder="Your full name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? "reg-name-error" : undefined}
              required
            />
            {fieldErrors.name && (
              <p id="reg-name-error" className={styles.errorText} role="alert">
                {fieldErrors.name}
              </p>
            )}
          </div>

          <div className={styles.field}>
            <label htmlFor="reg-email" className={styles.label}>
              Email
            </label>
            <input
              id="reg-email"
              type="email"
              className={`${styles.input} ${fieldErrors.email ? styles.inputInvalid : ""}`}
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? "reg-email-error" : undefined}
              required
            />
            {fieldErrors.email && (
              <p id="reg-email-error" className={styles.errorText} role="alert">
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div className={styles.field}>
            <label htmlFor="reg-password" className={styles.label}>
              Password (min 10 characters)
            </label>
            <div className={styles.inputWrap}>
              <input
                id="reg-password"
                type={showPassword ? "text" : "password"}
                className={`${styles.input} ${styles.inputWithIcon} ${
                  fieldErrors.password ? styles.inputInvalid : ""
                }`}
                placeholder="At least 10 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? "reg-password-error" : "reg-password-hint"}
                required
              />
              <PasswordVisibilityButton
                visible={showPassword}
                onToggle={() => setShowPassword((prev) => !prev)}
                targetName="entry"
              />
            </div>
            <div id="reg-password-hint" className={styles.strengthRow}>
              <div className={styles.strengthBars} aria-hidden="true">
                <span
                  className={`${styles.strengthBar} ${
                    strength === 1
                      ? styles.strengthBarWarn
                      : strength >= 2
                        ? styles.strengthBarActive
                        : ""
                  }`}
                />
                <span
                  className={`${styles.strengthBar} ${
                    strength >= 2 ? styles.strengthBarActive : ""
                  }`}
                />
                <span
                  className={`${styles.strengthBar} ${
                    strength >= 3 ? styles.strengthBarActive : ""
                  }`}
                />
              </div>
              <span
                className={`${styles.strengthHint} ${
                  password.length >= 10 ? styles.strengthHintReady : ""
                }`}
              >
                {password.length} / 10+ chars
              </span>
            </div>
            {fieldErrors.password && (
              <p id="reg-password-error" className={styles.errorText} role="alert">
                {fieldErrors.password}
              </p>
            )}
          </div>

          <div className={styles.field}>
            <label htmlFor="reg-confirm" className={styles.label}>
              Confirm password
            </label>
            <div className={styles.inputWrap}>
              <input
                id="reg-confirm"
                type={showConfirm ? "text" : "password"}
                className={`${styles.input} ${styles.inputWithIcon} ${
                  fieldErrors.confirmPassword ? styles.inputInvalid : ""
                }`}
                placeholder="Re-enter your password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                aria-describedby={fieldErrors.confirmPassword ? "reg-confirm-error" : undefined}
                required
              />
              <PasswordVisibilityButton
                visible={showConfirm}
                onToggle={() => setShowConfirm((prev) => !prev)}
                targetName="confirmation"
              />
            </div>
            {fieldErrors.confirmPassword && (
              <p id="reg-confirm-error" className={styles.errorText} role="alert">
                {fieldErrors.confirmPassword}
              </p>
            )}
          </div>

          <div className={styles.field}>
            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={acceptTerms}
                onChange={(e) => setAcceptTerms(e.target.checked)}
                aria-invalid={Boolean(fieldErrors.acceptTerms)}
                aria-describedby={fieldErrors.acceptTerms ? "reg-terms-error" : undefined}
              />
              <span>
                I accept the{" "}
                <Link to="/terms" onClick={(e) => e.stopPropagation()}>
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link to="/privacy-policy" onClick={(e) => e.stopPropagation()}>
                  Privacy Policy
                </Link>
                .
              </span>
            </label>
            {fieldErrors.acceptTerms && (
              <p id="reg-terms-error" className={styles.errorText} role="alert">
                {fieldErrors.acceptTerms}
              </p>
            )}
          </div>

          <button type="submit" className={styles.primaryBtn} disabled={mutation.isPending}>
            {mutation.isPending ? "Creating account..." : "Create account"}
          </button>
        </form>
      )}

      <div className={styles.switchRow}>
        <span>Already have an account?</span>
        <Link to="/login">Sign in</Link>
      </div>
    </AuthSplitLayout>
  );
}
