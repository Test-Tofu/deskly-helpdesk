import { useAuth } from "../context/AuthContext.js";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { StatCard } from "../components/StatCard.js";
import { dashboardNavItems } from "../components/Sidebar.js";
import { BuildingIcon, TagIcon, UserIcon } from "../components/icons.js";

/**
 * Deliberately minimal in DATA — proves the login flow actually works end
 * to end (token issued, stored, and accepted by GET /me) rather than
 * building out the real ticket dashboard, which is a separate, not-yet-
 * requested feature. The layout itself is the real deliverable this round:
 * a proper dashboard shell (stat cards + a roadmap card) instead of one
 * small box floating in a sea of white space.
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

      <div className="mt-6 rounded-xl border border-dashed border-slate-300 bg-white p-6">
        <h2 className="text-sm font-semibold text-slate-700">Coming up</h2>
        <p className="mt-1 text-sm text-slate-500">
          Tickets, team invites, and AI-drafted replies land in upcoming features — this dashboard will fill in
          around them.
        </p>
        <ul className="mt-4 flex flex-col gap-2 text-sm text-slate-500">
          <li className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
            Create and work customer support tickets with your team
          </li>
          <li className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
            Invite teammates as owner, admin, or agent
          </li>
          <li className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
            Ask AI for a drafted reply on any ticket
          </li>
        </ul>
      </div>
    </AppShell>
  );
}
