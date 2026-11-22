import { describeError } from "../lib/errors.js";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { Badge } from "../components/Badge.js";
import { Alert } from "../components/Alert.js";
import { adminNavItems } from "../components/Sidebar.js";
import { listAllUsers, type AdminUserRow } from "../lib/admin.js";
import { loadSession } from "../lib/tokens.js";

/** Every user across every organization. Role changes and user creation live on each organization's detail page. */
export function AdminUsersPage() {
  const accessToken = loadSession()?.accessToken ?? "";
  const [users, setUsers] = useState<AdminUserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    const handle = setTimeout(() => {
      listAllUsers(accessToken, search.trim() || undefined)
        .then(setUsers)
        .catch((err) => setError(describeError(err, "Could not load users.")));
    }, 200);
    return () => clearTimeout(handle);
  }, [accessToken, search]);

  return (
    <AppShell navItems={adminNavItems}>
      <PageHeader title="Users" subtitle="Everyone across every organization." />
      <input
        type="search"
        placeholder="Search by email or organization…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="mb-3 w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-deskly-500 focus:ring-2 focus:ring-deskly-500/40"
      />
      {error ? <Alert variant="error">{error}</Alert> : null}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-5 py-3">Email</th>
              <th className="px-5 py-3">Organization</th>
              <th className="px-5 py-3">Role</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3">Joined</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users?.map((u) => (
              <tr key={u.id} className="hover:bg-slate-50">
                <td className="px-5 py-3 text-slate-900">{u.email}</td>
                <td className="px-5 py-3">
                  <Link to={`/admin/organizations/${u.organization.id}`} className="text-deskly-600 hover:underline">
                    {u.organization.name}
                  </Link>
                </td>
                <td className="px-5 py-3">
                  <Badge variant={u.role === "OWNER" ? "success" : "neutral"}>{u.role}</Badge>
                </td>
                <td className="px-5 py-3">
                  {u.suspended ? (
                    <Badge variant="danger">Suspended</Badge>
                  ) : u.lockedUntil && new Date(u.lockedUntil) > new Date() ? (
                    <Badge variant="warning">Locked</Badge>
                  ) : u.organization.suspended ? (
                    <Badge variant="danger">Org suspended</Badge>
                  ) : (
                    <Badge variant="success">Active</Badge>
                  )}
                </td>
                <td className="px-5 py-3 text-slate-500">{new Date(u.createdAt).toLocaleDateString()}</td>
              </tr>
            ))}
            {users && users.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-5 py-6 text-center text-slate-400">
                  No users match.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        {!users && !error ? <p className="p-5 text-sm text-slate-400">Loading…</p> : null}
      </div>
    </AppShell>
  );
}
