import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext.js";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { StatCard } from "../components/StatCard.js";
import { Badge } from "../components/Badge.js";
import { Alert } from "../components/Alert.js";
import { adminNavItems } from "../components/Sidebar.js";
import { BuildingIcon, UsersIcon, SparkleIcon } from "../components/icons.js";
import { loadSession } from "../lib/tokens.js";
import { API_URL } from "../lib/config.js";

interface AdminOrganization {
  id: string;
  name: string;
  plan: string;
  subscriptionStatus: string;
  suspended: boolean;
  seatLimit: number;
  seatsUsed: number;
  aiDraftLimit: number;
  aiDraftsUsedThisMonth: number;
}

function statusBadge(org: AdminOrganization) {
  if (org.suspended) return <Badge variant="danger">Suspended</Badge>;
  if (org.subscriptionStatus === "PAST_DUE") return <Badge variant="warning">Past due</Badge>;
  if (org.subscriptionStatus === "CANCELED") return <Badge variant="neutral">Canceled</Badge>;
  return <Badge variant="success">Active</Badge>;
}

/**
 * Deliberately minimal in DATA, same spirit as DashboardPage.tsx — proves
 * the admin login actually works end to end rather than building the full
 * admin panel (plan editing, suspension, error log) this round. The
 * layout — stat summary + a real table instead of a bare list — is the
 * actual deliverable here.
 */
export function AdminDashboardPage() {
  const { admin } = useAuth();
  const [organizations, setOrganizations] = useState<AdminOrganization[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const session = loadSession();
    if (!session) return;

    let cancelled = false;
    fetch(`${API_URL}/admin/organizations`, { headers: { Authorization: `Bearer ${session.accessToken}` } })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`status ${res.status}`))))
      .then((body: { organizations: AdminOrganization[] }) => {
        if (!cancelled) setOrganizations(body.organizations);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load organizations.");
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const totals = organizations?.reduce(
    (acc, org) => ({
      seatsUsed: acc.seatsUsed + org.seatsUsed,
      aiDrafts: acc.aiDrafts + org.aiDraftsUsedThisMonth
    }),
    { seatsUsed: 0, aiDrafts: 0 }
  );

  return (
    <AppShell navItems={adminNavItems}>
      <PageHeader
        title="Organizations"
        subtitle={`Platform-wide view across every tenant${admin?.email ? ` — signed in as ${admin.email}` : ""}.`}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard icon={BuildingIcon} label="Organizations" value={organizations?.length ?? "—"} />
        <StatCard icon={UsersIcon} label="Seats in use" value={totals?.seatsUsed ?? "—"} />
        <StatCard icon={SparkleIcon} label="AI drafts this month" value={totals?.aiDrafts ?? "—"} />
      </div>

      <div className="mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {error ? (
          <div className="p-5">
            <Alert variant="error">{error}</Alert>
          </div>
        ) : null}
        {!organizations && !error ? <p className="p-5 text-sm text-slate-400">Loading…</p> : null}
        {organizations ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-5 py-3">Name</th>
                <th className="px-5 py-3">Plan</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Seats</th>
                <th className="px-5 py-3">AI drafts</th>
              </tr>
            </thead>
            <tbody>
              {organizations.map((org) => (
                <tr key={org.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                  <td className="px-5 py-3 font-medium text-slate-900">{org.name}</td>
                  <td className="px-5 py-3 text-slate-600">{org.plan}</td>
                  <td className="px-5 py-3">{statusBadge(org)}</td>
                  <td className="px-5 py-3 text-slate-600">
                    {org.seatsUsed}/{org.seatLimit}
                  </td>
                  <td className="px-5 py-3 text-slate-600">
                    {org.aiDraftsUsedThisMonth}/{org.aiDraftLimit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>

      <p className="mt-4 text-sm text-slate-400">
        Changing plans, suspending organizations, and the error log are next features.
      </p>
    </AppShell>
  );
}
