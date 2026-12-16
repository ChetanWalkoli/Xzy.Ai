import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProtectedRoute } from "./ProtectedRoute";
import { RegisterPage } from "../features/auth/pages/RegisterPage";
import { LoginPage } from "../features/auth/pages/LoginPage";
import { VerifyEmailPage } from "../features/auth/pages/VerifyEmailPage";
import { ForgotPasswordPage } from "../features/auth/pages/ForgotPasswordPage";
import { ResetPasswordPage } from "../features/auth/pages/ResetPasswordPage";
import { SecurityPage } from "../features/auth/pages/SecurityPage";
import { AdminMfaPage } from "../features/auth/pages/AdminMfaPage";
import { PricingPage } from "../features/billing/PricingPage";
import { CreditsPage } from "../features/billing/CreditsPage";
import { BillingPage } from "../features/billing/BillingPage";
import { HumanizerPage } from "../features/humanizer/HumanizerPage";
import { HumanizationHistoryPage } from "../features/humanizer/HumanizationHistoryPage";
import { DashboardOverviewPage } from "../features/dashboard/DashboardOverviewPage";
import { DocumentsPage } from "../features/dashboard/DocumentsPage";
import { AdminOverviewPage } from "../features/admin/AdminOverviewPage";
import { AdminUsersPage } from "../features/admin/AdminUsersPage";
import { AdminPlansPage } from "../features/admin/AdminPlansPage";
import { AdminPaymentsPage } from "../features/admin/AdminPaymentsPage";
import { AdminJobsPage } from "../features/admin/AdminJobsPage";
import { AdminAuditLogsPage } from "../features/admin/AdminAuditLogsPage";
import { AdminSupportPage } from "../features/admin/AdminSupportPage";
import { AdminSupportDetailPage } from "../features/admin/AdminSupportDetailPage";
import { NotificationsPage } from "../features/notifications/NotificationsPage";
import { SupportTicketsPage } from "../features/support/SupportTicketsPage";
import { SupportTicketDetailPage } from "../features/support/SupportTicketDetailPage";
import { PrivacyPage } from "../features/privacy/PrivacyPage";
import { HomePage } from "../features/marketing/HomePage";
import { LegalPage } from "../features/marketing/LegalPage";

const queryClient = new QueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/privacy-policy" element={<LegalPage kind="privacy" />} />
          <Route path="/terms" element={<LegalPage kind="terms" />} />
          <Route path="/refund-policy" element={<LegalPage kind="refund" />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <DashboardOverviewPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/documents"
            element={
              <ProtectedRoute>
                <DocumentsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings"
            element={
              <ProtectedRoute>
                <SecurityPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/notifications"
            element={
              <ProtectedRoute>
                <NotificationsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/support"
            element={
              <ProtectedRoute>
                <SupportTicketsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/support/:ticketId"
            element={
              <ProtectedRoute>
                <SupportTicketDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/humanizer"
            element={
              <ProtectedRoute>
                <HumanizerPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/humanizer/history"
            element={
              <ProtectedRoute>
                <HumanizationHistoryPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/credits"
            element={
              <ProtectedRoute>
                <CreditsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/billing"
            element={
              <ProtectedRoute>
                <BillingPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/security"
            element={
              <ProtectedRoute>
                <SecurityPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/privacy"
            element={
              <ProtectedRoute>
                <PrivacyPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/mfa"
            element={
              <ProtectedRoute requiredRole="admin" allowMfaPending>
                <AdminMfaPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminOverviewPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/users"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminUsersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/plans"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminPlansPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/payments"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminPaymentsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/jobs"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminJobsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/audit-logs"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminAuditLogsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/support"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminSupportPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/support/:ticketId"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminSupportDetailPage />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
