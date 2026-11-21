import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext.js";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { Button } from "../components/Button.js";
import { Alert } from "../components/Alert.js";
import { Modal } from "../components/Modal.js";
import { Badge } from "../components/Badge.js";
import { InviteTeammateForm } from "../components/InviteTeammateForm.js";
import { dashboardNavItems } from "../components/Sidebar.js";
import { listInvites, revokeInvite, type Invite } from "../lib/invites.js";
import { listAssignableUsers, type TicketUser } from "../lib/tickets.js";
import { loadSession } from "../lib/tokens.js";

/**
 * Feature list item 3 / definition-of-done.md #11: owners and admins invite
 * teammates, gated by the organization's seat limit; agents can see the
 * team but the invite button and revoke controls are hidden for them (the
 * backend refuses the same actions with 403 regardless — this is just not
 * offering a button that would fail).
 */
export function TeamPage() {
  const { user } = useAuth();
  const canInvite = user?.role === "OWNER" || user?.role === "ADMIN";
  const accessToken = loadSession()?.accessToken ?? "";

  const [members, setMembers] = useState<TicketUser[] | null>(null);
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [devInviteLink, setDevInviteLink] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    // /tickets/assignable-users doubles as "everyone in my organization" —
    // there's no dedicated /users listing endpoint (see tickets/routes.ts),
    // and this page is the first place that needed one anyway.
    Promise.all([listAssignableUsers(accessToken), canInvite ? listInvites(accessToken) : Promise.resolve([])])
      .then(([users, pendingInvites]) => {
        setMembers(users);
        setInvites(pendingInvites);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load your team."));
  }, [accessToken, canInvite]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleRevoke(id: string) {
    try {
      await revokeInvite(accessToken, id);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke that invite.");
    }
  }

  return (
    <AppShell navItems={dashboardNavItems}>
      <PageHeader
        title="Team"
        subtitle="Everyone in your organization. No one outside it appears here."
        actions={canInvite ? <Button onClick={() => setIsInviteOpen(true)}>Invite teammate</Button> : undefined}
      />

      {error ? <Alert variant="error">{error}</Alert> : null}
      {devInviteLink ? (
        <Alert variant="info">
          Invite sent. No email provider is wired up yet, so here's the link directly:{" "}
          <span className="break-all font-mono text-xs">{devInviteLink}</span>
        </Alert>
      ) : null}

      <div className="mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Role</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {members?.map((member) => (
              <tr key={member.id}>
                <td className="px-4 py-3 text-slate-900">{member.email}</td>
                <td className="px-4 py-3">
                  <Badge variant={member.role === "OWNER" ? "success" : member.role === "ADMIN" ? "neutral" : "neutral"}>
                    {member.role}
                  </Badge>
                </td>
              </tr>
            ))}
            {members && members.length === 0 ? (
              <tr>
                <td colSpan={2} className="px-4 py-6 text-center text-slate-400">
                  No teammates yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {canInvite ? (
        <div className="mt-6">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Pending invites</h2>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invites?.map((invite) => (
                  <tr key={invite.id}>
                    <td className="px-4 py-3 text-slate-900">{invite.email}</td>
                    <td className="px-4 py-3">
                      <Badge variant="neutral">{invite.role}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      {invite.expired ? <Badge variant="warning">Expired</Badge> : <Badge variant="success">Pending</Badge>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleRevoke(invite.id)}
                        className="text-sm font-medium text-red-600 hover:text-red-700"
                      >
                        Revoke
                      </button>
                    </td>
                  </tr>
                ))}
                {invites && invites.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-400">
                      No pending invites.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {isInviteOpen ? (
        <Modal title="Invite teammate" onClose={() => setIsInviteOpen(false)}>
          <InviteTeammateForm
            accessToken={accessToken}
            canInviteAdmins={user?.role === "OWNER"}
            onInvited={(result) => {
              setIsInviteOpen(false);
              setDevInviteLink(result.devInviteLink ?? null);
              load();
            }}
          />
        </Modal>
      ) : null}
    </AppShell>
  );
}
