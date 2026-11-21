import { useAuth } from "../context/AuthContext.js";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { dashboardNavItems, adminNavItems } from "../components/Sidebar.js";

/**
 * Placeholder so the sidebar's Settings button has somewhere real to go
 * instead of a dead link — no actual settings exist to configure yet for
 * either account kind. Shared by both: the sidebar it renders (which nav
 * items) still matches whichever kind is actually signed in.
 */
export function SettingsPage() {
  const { accountKind, user, admin } = useAuth();
  const isAdmin = accountKind === "admin";

  return (
    <AppShell navItems={isAdmin ? adminNavItems : dashboardNavItems}>
      <PageHeader title="Settings" subtitle="Nothing to configure yet — this page is a placeholder." />
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">Account</h2>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-slate-500">Signed in as</dt>
            <dd className="mt-0.5 font-medium text-slate-900">{isAdmin ? admin?.email : user?.email}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Account type</dt>
            <dd className="mt-0.5 font-medium text-slate-900">{isAdmin ? "Platform admin" : user?.role}</dd>
          </div>
        </dl>
      </div>
    </AppShell>
  );
}
