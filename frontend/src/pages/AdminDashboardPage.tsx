import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext.js";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { StatCard } from "../components/StatCard.js";
import { Badge } from "../components/Badge.js";
import { Alert } from "../components/Alert.js";
import { adminNavItems } from "../components/Sidebar.js";
import { BuildingIcon, UsersIcon, SparkleIcon } from "../components/icons.js";
import { loadSession } from "../lib/tokens.js";
import { listOrganizations, type AdminOrganizationSummary } from "../lib/admin.js";

function statusBadge(org: AdminOrganizationSummary) {
  if (org.suspended) return <Badge variant="danger">Suspended</Badge>;
  if (org.subscriptionStatus === "PAST_DUE") return <Badge variant="warning">Past due</Badge>;
  if (org.subscriptionStatus === "CANCELED") return <Badge variant="neutral">Canceled</Badge>;
  return <Badge variant="success">Active</Badge>;
}

/**
 * The platform-wide landing page: every organization, at a glance. Plan
 * editing, membership management (role changes, creating users), and
 * suspension all live one click away on AdminOrgDetailPage — this page's
 * job is just to get the admin to the right organization fast.
 */
export function AdminDashboardPage() {
  const { admin } = useAuth();
  const [organizations, setOrganizations] = useState<AdminOrganizationSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const session = loadSession();
    if (!session) return;

    let cancelled = false;
    listOrganizations(session.accessToken)
      .then((orgs) => {
        if (!cancelled) setOrganizations(orgs);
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
                  <td className="px-5 py-3 font-medium text-slate-900">
                    <Link to={`/admin/organizations/${org.id}`} className="hover:text-deskly-600 hover:underline">
                      {org.name}
                    </Link>
                  </td>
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
        Click an organization to manage its plan, membership, and suspension.
      </p>
    </AppShell>
  );
}
