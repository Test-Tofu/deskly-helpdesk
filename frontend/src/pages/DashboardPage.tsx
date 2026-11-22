import { useAuth } from "../context/AuthContext.js";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { StatCard } from "../components/StatCard.js";
import { dashboardNavItems } from "../components/Sidebar.js";
import { BuildingIcon, TagIcon, UserIcon } from "../components/icons.js";

/**
 * Landing page after login: who you are and which organization you are in.
 * Minimal on purpose; tickets, team, and billing each have their own page
 * in the sidebar.
 */
export function DashboardPage() {
  const { user, organization } = useAuth();
  const firstName = user?.email.split("@")[0] ?? "there";

  return (
    <AppShell navItems={dashboardNavItems}>
      <PageHeader title="Dashboard" subtitle={`Welcome back, ${firstName}.`} />

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard icon={BuildingIcon} label="Organization" value={organization?.name ?? "—"} hint={organization?.slug} />
        <StatCard icon={TagIcon} label="Your role" value={user?.role ?? "—"} />
        <StatCard icon={UserIcon} label="Signed in as" value={user?.email ?? "—"} />
      </div>
    </AppShell>
  );
}
