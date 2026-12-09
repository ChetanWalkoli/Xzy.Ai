import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { verifyEmailSchema } from "@xzy/validation";
import { ApiClientError } from "../../../lib/api-client";
import { authApi } from "../auth.api";
import { AuthCardLayout } from "../AuthLayout";
import styles from "../AuthLayout.module.scss";

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const initialToken = searchParams.get("token") ?? "";
  const [token, setToken] = useState(initialToken);
  const [verified, setVerified] = useState(false);
  const attemptedRef = useRef(false);

  const mutation = useMutation({
    mutationFn: authApi.verifyEmail,
    onSuccess: () => setVerified(true)
  });

  useEffect(() => {
    if (attemptedRef.current) return;
    if (initialToken && verifyEmailSchema.safeParse({ token: initialToken }).success) {
      attemptedRef.current = true;
      mutation.mutate({ token: initialToken });
    }
  }, []);

  return (
    <AuthCardLayout>
      <h1 className={styles.title}>Verify your email</h1>
      <p className={styles.subtitle}>Confirming your verification token.</p>

      {verified ? (
        <div className={styles.alertSuccess} role="status">
          Your email has been verified. You can now <Link to="/login">sign in</Link> or return to{" "}
          <Link to="/security">Account Security</Link>.
        </div>
      ) : (
        <div className={styles.form}>
          {mutation.isError && (
            <div className={styles.alertError} role="alert">
              {mutation.error instanceof ApiClientError
                ? mutation.error.message
                : "Verification failed."}
            </div>
          )}

          <div className={styles.field}>
            <label htmlFor="verify-token" className={styles.label}>
              Verification token
            </label>
            <input
              id="verify-token"
              type="text"
              className={styles.input}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </div>

          <button
            type="button"
            className={styles.button}
            disabled={mutation.isPending || !token}
            onClick={() => mutation.mutate({ token })}
          >
            {mutation.isPending ? "Verifying..." : "Verify email"}
          </button>
        </div>
      )}
    </AuthCardLayout>
  );
}
