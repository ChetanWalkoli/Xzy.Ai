import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { mfaCodeSchema, mfaRecoverySchema } from "@xzy/validation";
import { ApiClientError } from "../../../lib/api-client";
import { authApi } from "../auth.api";
import styles from "../AuthLayout.module.scss";

export function AdminMfaPage() {
  const queryClient = useQueryClient();
  const meQuery = useQuery({ queryKey: ["auth", "me"], queryFn: authApi.me });

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [secretMasked, setSecretMasked] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pingResult, setPingResult] = useState<string | null>(null);

  const enrollMutation = useMutation({
    mutationFn: authApi.enrollMfa,
    onSuccess: async (data) => {
      setSecretMasked(data.secretMasked);
      const url = await QRCode.toDataURL(data.otpauthUri);
      setQrDataUrl(url);
    }
  });

  const verifyEnrollMutation = useMutation({
    mutationFn: authApi.verifyMfaEnrollment,
    onSuccess: async (data) => {
      setRecoveryCodes(data.recoveryCodes);
      setCode("");
      await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
    }
  });

  const verifyLoginMutation = useMutation({
    mutationFn: authApi.verifyMfa,
    onSuccess: async () => {
      setCode("");
      await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
    }
  });

  const recoveryMutation = useMutation({
    mutationFn: authApi.verifyMfaRecovery,
    onSuccess: async () => {
      setRecoveryCode("");
      await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
    }
  });

  const pingMutation = useMutation({
    mutationFn: authApi.adminPing,
    onSuccess: (data) => {
      setPingResult(`Admin endpoint verified (adminMfaVerified=${String(data.adminMfaVerified)})`);
    }
  });

  const user = meQuery.data?.user;
  const mfaPending = meQuery.data?.mfaPending ?? true;

  function handleVerifyEnrollment(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = mfaCodeSchema.safeParse({ code });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Enter a 6-digit code");
      return;
    }
    verifyEnrollMutation.mutate(parsed.data);
  }

  function handleVerifyLogin(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (useRecovery) {
      const parsed = mfaRecoverySchema.safeParse({ recoveryCode });
      if (!parsed.success) {
        setFormError(parsed.error.issues[0]?.message ?? "Enter a recovery code");
        return;
      }
      recoveryMutation.mutate(parsed.data);
    } else {
      const parsed = mfaCodeSchema.safeParse({ code });
      if (!parsed.success) {
        setFormError(parsed.error.issues[0]?.message ?? "Enter a 6-digit code");
        return;
      }
      verifyLoginMutation.mutate(parsed.data);
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <Link to="/security" className={styles.brand}>
          xzy.ai Admin MFA
        </Link>
        <nav className={styles.navLinks}>
          <Link to="/security" className={styles.navLink}>
            Account Security
          </Link>
        </nav>
      </header>

      <main className={styles.wideCard}>
        {recoveryCodes && (
          <section className={styles.panel}>
            <h2 className={styles.title}>Save your recovery codes</h2>
            <p className={styles.subtitle}>
              Each recovery code can be used once. They will not be shown again.
            </p>
            <div className={styles.codeGrid}>
              {recoveryCodes.map((item) => (
                <div key={item} className={styles.recoveryCode}>
                  {item}
                </div>
              ))}
            </div>
          </section>
        )}

        {user && !user.mfaEnabled && (
          <section className={styles.panel}>
            <h1 className={styles.title}>Enroll Administrator TOTP MFA</h1>
            <p className={styles.subtitle}>
              TOTP MFA is mandatory for all administrator accounts before accessing admin routes.
            </p>

            {!qrDataUrl ? (
              <button
                type="button"
                className={styles.button}
                onClick={() => enrollMutation.mutate()}
                disabled={enrollMutation.isPending}
              >
                {enrollMutation.isPending ? "Generating secret..." : "Begin MFA enrollment"}
              </button>
            ) : (
              <div className={styles.form}>
                <img src={qrDataUrl} alt="TOTP QR code" className={styles.qrImage} />
                <p className={styles.subtitle}>
                  Masked secret: <span className={styles.mono}>{secretMasked}</span>
                </p>

                <form className={styles.form} onSubmit={handleVerifyEnrollment} noValidate>
                  {(formError || verifyEnrollMutation.isError) && (
                    <div className={styles.alertError} role="alert">
                      {formError ??
                        (verifyEnrollMutation.error instanceof ApiClientError
                          ? verifyEnrollMutation.error.message
                          : "Verification failed.")}
                    </div>
                  )}

                  <div className={styles.field}>
                    <label htmlFor="mfa-enroll-code" className={styles.label}>
                      6-digit authenticator code
                    </label>
                    <input
                      id="mfa-enroll-code"
                      type="text"
                      inputMode="numeric"
                      className={styles.input}
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    className={styles.button}
                    disabled={verifyEnrollMutation.isPending}
                  >
                    {verifyEnrollMutation.isPending ? "Enabling..." : "Verify & enable MFA"}
                  </button>
                </form>
              </div>
            )}
          </section>
        )}

        {user && user.mfaEnabled && mfaPending && (
          <section className={styles.panel}>
            <h1 className={styles.title}>Administrator MFA Verification</h1>
            <p className={styles.subtitle}>
              Verify your 6-digit authenticator code or enter a single-use recovery code.
            </p>

            <form className={styles.form} onSubmit={handleVerifyLogin} noValidate>
              {(formError || verifyLoginMutation.isError || recoveryMutation.isError) && (
                <div className={styles.alertError} role="alert">
                  {formError ??
                    (verifyLoginMutation.error instanceof ApiClientError
                      ? verifyLoginMutation.error.message
                      : recoveryMutation.error instanceof ApiClientError
                        ? recoveryMutation.error.message
                        : "MFA verification failed.")}
                </div>
              )}

              {!useRecovery ? (
                <div className={styles.field}>
                  <label htmlFor="mfa-login-code" className={styles.label}>
                    6-digit authenticator code
                  </label>
                  <input
                    id="mfa-login-code"
                    type="text"
                    inputMode="numeric"
                    className={styles.input}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    required
                  />
                </div>
              ) : (
                <div className={styles.field}>
                  <label htmlFor="mfa-recovery-code" className={styles.label}>
                    Single-use recovery code
                  </label>
                  <input
                    id="mfa-recovery-code"
                    type="text"
                    className={styles.input}
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    required
                  />
                </div>
              )}

              <div style={{ display: "flex", gap: "12px" }}>
                <button
                  type="submit"
                  className={styles.button}
                  disabled={verifyLoginMutation.isPending || recoveryMutation.isPending}
                >
                  Verify MFA
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => {
                    setFormError(null);
                    setUseRecovery((prev) => !prev);
                  }}
                >
                  {useRecovery ? "Use authenticator code" : "Use recovery code"}
                </button>
              </div>
            </form>
          </section>
        )}

        {user && !mfaPending && (
          <section className={styles.panel}>
            <h2 className={styles.title}>Administrator MFA Verified</h2>
            <p className={styles.subtitle}>
              Your session has completed mandatory TOTP verification.
            </p>
            <button
              type="button"
              className={styles.button}
              onClick={() => pingMutation.mutate()}
              disabled={pingMutation.isPending}
            >
              Test protected admin endpoint
            </button>
            {pingResult && (
              <div className={styles.alertSuccess} style={{ marginTop: "12px" }}>
                {pingResult}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
