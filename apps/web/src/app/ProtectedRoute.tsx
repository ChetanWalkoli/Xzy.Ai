import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { UserRole } from "@xzy/shared-types";
import { ApiClientError } from "../lib/api-client";
import { authApi } from "../features/auth/auth.api";
import { useAuthUiStore } from "../stores/auth.store";
import styles from "../features/auth/AuthLayout.module.scss";

export function ProtectedRoute({
  children,
  requiredRole,
  allowMfaPending = false
}: {
  children: ReactNode;
  requiredRole?: UserRole;
  allowMfaPending?: boolean;
}) {
  const location = useLocation();
  const setSessionNotice = useAuthUiStore((s) => s.setSessionNotice);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["auth", "me"],
    queryFn: authApi.me,
    retry: false
  });

  if (isLoading) {
    return (
      <main className={styles.authCenter}>
        <p className={styles.subtitle}>Checking session...</p>
      </main>
    );
  }

  if (isError || !data) {
    if (error instanceof ApiClientError && error.status === 401) {
      setSessionNotice("Your session expired or was revoked. Please sign in again.");
    }
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (requiredRole && data.user.role !== requiredRole) {
    return <Navigate to="/dashboard" replace />;
  }

  if (data.user.role === "admin" && data.mfaPending && !allowMfaPending) {
    return <Navigate to="/admin/mfa" replace />;
  }

  return <>{children}</>;
}
