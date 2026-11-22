import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext.js";
import { RequireAuth } from "./components/RequireAuth.js";
import { LoginPage } from "./pages/LoginPage.js";
import { DashboardPage } from "./pages/DashboardPage.js";
import { AdminDashboardPage } from "./pages/AdminDashboardPage.js";
import { AdminOrgDetailPage } from "./pages/AdminOrgDetailPage.js";
import { SettingsPage } from "./pages/SettingsPage.js";
import { TicketsBoardPage } from "./pages/TicketsBoardPage.js";
import { TicketDetailPage } from "./pages/TicketDetailPage.js";
import { TeamPage } from "./pages/TeamPage.js";
import { BillingPage } from "./pages/BillingPage.js";
import { AcceptInvitePage } from "./pages/AcceptInvitePage.js";
import { AdminUsersPage } from "./pages/AdminUsersPage.js";
import { AdminErrorsPage } from "./pages/AdminErrorsPage.js";
import { AdminAiSettingsPage } from "./pages/AdminAiSettingsPage.js";
import { ForgotPasswordPage } from "./pages/ForgotPasswordPage.js";
import { ResetPasswordPage } from "./pages/ResetPasswordPage.js";
import { SignupPage } from "./pages/SignupPage.js";
import { AdminMessagesPage } from "./pages/AdminMessagesPage.js";

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/accept-invite" element={<AcceptInvitePage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/admin/messages" element={<RequireAuth kind="admin"><AdminMessagesPage /></RequireAuth>} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/admin/users" element={<RequireAuth kind="admin"><AdminUsersPage /></RequireAuth>} />
          <Route path="/admin/errors" element={<RequireAuth kind="admin"><AdminErrorsPage /></RequireAuth>} />
          <Route path="/admin/ai-settings" element={<RequireAuth kind="admin"><AdminAiSettingsPage /></RequireAuth>} />
          <Route
            path="/"
            element={
              <RequireAuth kind="tenant">
                <DashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/tickets"
            element={
              <RequireAuth kind="tenant">
                <TicketsBoardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/tickets/:id"
            element={
              <RequireAuth kind="tenant">
                <TicketDetailPage />
              </RequireAuth>
            }
          />
          <Route
            path="/team"
            element={
              <RequireAuth kind="tenant">
                <TeamPage />
              </RequireAuth>
            }
          />
          <Route
            path="/billing"
            element={
              <RequireAuth kind="tenant">
                <BillingPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin"
            element={
              <RequireAuth kind="admin">
                <AdminDashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/organizations/:id"
            element={
              <RequireAuth kind="admin">
                <AdminOrgDetailPage />
              </RequireAuth>
            }
          />
          <Route
            path="/settings"
            element={
              <RequireAuth kind="any">
                <SettingsPage />
              </RequireAuth>
            }
          />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
