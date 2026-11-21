import { useAuth } from "../context/AuthContext.js";
import { AppShell } from "../components/AppShell.js";
import { dashboardNavItems, adminNavItems } from "../components/Sidebar.js";

/**
 * Placeholder so the sidebar's Settings button has somewhere real to go
 * instead of a dead link — no actual settings exist to configure yet for
 * either account kind. Shared by both: the sidebar it renders (nav items,
 * admin-link visibility) still matches whichever kind is actually signed in.
 */
export function SettingsPage() {
  const { accountKind } = useAuth();
  const isAdmin = accountKind === "admin";

  return (
    <AppShell navItems={isAdmin ? adminNavItems : dashboardNavItems} showAdminLink={!isAdmin}>
      <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
        <h1 className="text-2xl font-semibold text-deskly-700">Settings</h1>
        <p className="text-sm text-slate-500">Nothing to configure yet — this page is a placeholder.</p>
      </div>
    </AppShell>
  );
}
