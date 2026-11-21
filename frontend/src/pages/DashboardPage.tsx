import { useAuth } from "../context/AuthContext.js";
import { AppShell } from "../components/AppShell.js";
import { dashboardNavItems } from "../components/Sidebar.js";

/**
 * Deliberately minimal — proves the login flow actually works end to end
 * (token issued, stored, and accepted by GET /me) rather than building out
 * the real ticket dashboard, which is a separate, not-yet-requested feature.
 * Logout now lives in the sidebar (AppShell), not on this page itself.
 */
export function DashboardPage() {
  const { user, organization } = useAuth();

  return (
    <AppShell navItems={dashboardNavItems} showAdminLink>
      <div className="flex h-full flex-col items-center justify-center gap-4 px-4">
        <div className="w-full max-w-sm rounded-lg border border-slate-200 p-5 text-center shadow-sm">
          <p className="text-slate-700">
            Signed in as <span className="font-medium">{user?.email}</span>
          </p>
          <p className="mt-1 text-sm text-slate-500">
            Role: {user?.role} {organization ? `· ${organization.name}` : null}
          </p>
        </div>
        <p className="text-sm text-slate-400">Tickets, invites, and AI drafts land in future features.</p>
      </div>
    </AppShell>
  );
}
