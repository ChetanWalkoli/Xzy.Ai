import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { forgotPasswordSchema } from "@xzy/validation";
import { authApi } from "../auth.api";
import { AuthCardLayout } from "../AuthLayout";
import styles from "../AuthLayout.module.scss";

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: authApi.forgotPassword,
    onSuccess: (data) => setSubmittedMsg(data.message)
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorText(null);
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setErrorText(parsed.error.issues[0]?.message ?? "Enter a valid email");
      return;
    }
    mutation.mutate(parsed.data);
  }

  return (
    <AuthCardLayout>
      <h1 className={styles.title}>Forgot password</h1>
      <p className={styles.subtitle}>We will send a one-time reset link to your email.</p>

      {submittedMsg ? (
        <div className={styles.alertSuccess} role="status">
          {submittedMsg}
        </div>
      ) : (
        <form className={styles.form} onSubmit={handleSubmit} noValidate>
          <div className={styles.field}>
            <label htmlFor="forgot-email" className={styles.label}>
              Email
            </label>
            <input
              id="forgot-email"
              type="email"
              className={styles.input}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
            {errorText && <p className={styles.errorText}>{errorText}</p>}
          </div>

          <button type="submit" className={styles.button} disabled={mutation.isPending}>
            {mutation.isPending ? "Sending..." : "Send reset link"}
          </button>
        </form>
      )}

      <div className={styles.footerLinks}>
        <Link to="/login">Back to sign in</Link>
      </div>
    </AuthCardLayout>
  );
}
