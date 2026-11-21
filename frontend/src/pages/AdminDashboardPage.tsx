import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext.js";
import { AppShell } from "../components/AppShell.js";
import { adminNavItems } from "../components/Sidebar.js";
import { Alert } from "../components/Alert.js";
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

/**
 * Deliberately minimal, same spirit as DashboardPage.tsx — proves the
 * admin login actually works end to end (token issued, stored, accepted
 * by a real admin-only route) rather than building the full admin panel
 * (plan editing, suspension, error log) this round. Logout now lives in
 * the sidebar (AppShell), not on this page itself. No "Admin" sidebar
 * link here — you're already on it, see docs/decisions.md.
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

  return (
    <AppShell navItems={adminNavItems}>
      <div className="flex h-full flex-col items-center gap-4 px-4 py-10">
        <h1 className="text-2xl font-semibold text-deskly-700">Platform Admin</h1>
        <p className="text-sm text-slate-500">
          Signed in as platform admin{admin?.email ? ` (${admin.email})` : ""}
        </p>

        <div className="w-full max-w-2xl rounded-lg border border-slate-200 p-5 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Organizations</h2>
          {error ? <Alert variant="error">{error}</Alert> : null}
          {!organizations && !error ? <p className="text-sm text-slate-400">Loading…</p> : null}
          {organizations ? (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1 pr-2">Name</th>
                  <th className="py-1 pr-2">Plan</th>
                  <th className="py-1 pr-2">Status</th>
                  <th className="py-1 pr-2">Seats</th>
                  <th className="py-1 pr-2">AI drafts</th>
                </tr>
              </thead>
              <tbody>
                {organizations.map((org) => (
                  <tr key={org.id} className="border-b border-slate-100">
                    <td className="py-1 pr-2">{org.name}</td>
                    <td className="py-1 pr-2">{org.plan}</td>
                    <td className="py-1 pr-2">{org.suspended ? "Suspended" : org.subscriptionStatus}</td>
                    <td className="py-1 pr-2">
                      {org.seatsUsed}/{org.seatLimit}
                    </td>
                    <td className="py-1 pr-2">
                      {org.aiDraftsUsedThisMonth}/{org.aiDraftLimit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>

        <p className="text-sm text-slate-400">
          Changing plans, suspending organizations, and the error log are next features.
        </p>
      </div>
    </AppShell>
  );
}
