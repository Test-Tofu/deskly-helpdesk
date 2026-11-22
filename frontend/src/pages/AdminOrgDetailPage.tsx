import { describeError } from "../lib/errors.js";
import { InviteLinkNotice } from "../components/InviteLinkNotice.js";
import { useCallback, useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { Button } from "../components/Button.js";
import { Alert } from "../components/Alert.js";
import { Badge } from "../components/Badge.js";
import { Modal } from "../components/Modal.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { TextField } from "../components/TextField.js";
import { AdminCreateUserForm } from "../components/AdminCreateUserForm.js";
import { adminNavItems } from "../components/Sidebar.js";
import {
  getOrganization,
  updateOrganizationLimits,
  setOrganizationSuspension,
  setOrganizationPlan,
  changeUserRole,
  setUserSuspension,
  deleteUser,
  cancelOrganizationInvite,
  listOrganizationInvites,
  ApiError,
  type AdminOrganizationDetail,
  type AdminOrgUser,
  type AdminInvite,
  type OrgRole,
  formatMicroUsd
} from "../lib/admin.js";
import { loadSession } from "../lib/tokens.js";

function statusBadge(org: AdminOrganizationDetail) {
  if (org.suspended) return <Badge variant="danger">Suspended</Badge>;
  if (org.subscriptionStatus === "PAST_DUE") return <Badge variant="warning">Past due</Badge>;
  if (org.subscriptionStatus === "CANCELED") return <Badge variant="neutral">Canceled</Badge>;
  return <Badge variant="success">Active</Badge>;
}

/**
 * Platform admin's view into ONE organization — the answer to "an admin
 * can grant owners and take away owners" and "an admin can create an
 * agent for that organization" (docs/decisions.md): a role selector per
 * user (OWNER or AGENT — the admin, not any tenant, is the only one who
 * can grant an org's highest role) and a "Create user" button that
 * creates an account directly in THIS org, not the admin's own (platform
 * admins have no organization of their own at all — see the
 * PlatformAdmin model comment in prisma/schema.prisma).
 */
export function AdminOrgDetailPage() {
  const { id } = useParams<{ id: string }>();
  const accessToken = loadSession()?.accessToken ?? "";

  const [org, setOrg] = useState<AdminOrganizationDetail | null>(null);
  const [invites, setInvites] = useState<AdminInvite[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devInviteLink, setDevInviteLink] = useState<string | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [seatLimitInput, setSeatLimitInput] = useState("");
  const [aiDraftLimitInput, setAiDraftLimitInput] = useState("");
  const [isSavingLimits, setIsSavingLimits] = useState(false);
  const [isTogglingSuspension, setIsTogglingSuspension] = useState(false);
  const [userToDelete, setUserToDelete] = useState<AdminOrgUser | null>(null);
  const [isDeletingUser, setIsDeletingUser] = useState(false);

  const load = useCallback(() => {
    if (!id) return;
    setError(null);
    Promise.all([getOrganization(accessToken, id), listOrganizationInvites(accessToken, id)])
      .then(([detail, pendingInvites]) => {
        setOrg(detail.organization);
        setSeatLimitInput(String(detail.organization.seatLimit));
        setAiDraftLimitInput(String(detail.organization.aiDraftLimit));
        setInvites(pendingInvites);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setError(describeError(err, "Could not load this organization."));
        }
      });
  }, [accessToken, id]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleRoleChange(userId: string, role: OrgRole) {
    if (!id) return;
    setError(null);
    try {
      await changeUserRole(accessToken, id, userId, role);
      load();
    } catch (err) {
      setError(describeError(err, "Could not change that user's role."));
    }
  }

  async function handleToggleUserSuspension(user: AdminOrgUser) {
    if (!id) return;
    setError(null);
    try {
      await setUserSuspension(accessToken, id, user.id, !user.suspended);
      load();
    } catch (err) {
      setError(describeError(err, "Could not change that user's suspension."));
    }
  }

  async function handleConfirmDeleteUser() {
    if (!id || !userToDelete) return;
    setIsDeletingUser(true);
    setError(null);
    try {
      await deleteUser(accessToken, id, userToDelete.id);
      setUserToDelete(null);
      load();
    } catch (err) {
      setUserToDelete(null);
      setError(describeError(err, "Could not delete that user."));
    } finally {
      setIsDeletingUser(false);
    }
  }

  async function handleCancelInvite(inviteId: string) {
    if (!id) return;
    setError(null);
    try {
      await cancelOrganizationInvite(accessToken, id, inviteId);
      load();
    } catch (err) {
      setError(describeError(err, "Could not cancel that invite."));
    }
  }

  async function handleSaveLimits() {
    if (!id) return;
    setIsSavingLimits(true);
    setError(null);
    try {
      const updated = await updateOrganizationLimits(accessToken, id, {
        seatLimit: Number(seatLimitInput),
        aiDraftLimit: Number(aiDraftLimitInput)
      });
      setOrg((prev) => (prev ? { ...prev, ...updated } : prev));
    } catch (err) {
      setError(describeError(err, "Could not save limits."));
    } finally {
      setIsSavingLimits(false);
    }
  }

  async function handleSetPlan(plan: "FREE" | "PRO") {
    if (!id) return;
    setError(null);
    try {
      await setOrganizationPlan(accessToken, id, plan);
      load();
    } catch (err) {
      setError(describeError(err, "Could not change the plan."));
    }
  }

  async function handleToggleSuspension() {
    if (!id || !org) return;
    setIsTogglingSuspension(true);
    setError(null);
    try {
      const updated = await setOrganizationSuspension(accessToken, id, !org.suspended);
      setOrg((prev) => (prev ? { ...prev, ...updated } : prev));
    } catch (err) {
      setError(describeError(err, "Could not change suspension state."));
    } finally {
      setIsTogglingSuspension(false);
    }
  }

  if (notFound) {
    return (
      <AppShell navItems={adminNavItems}>
        <PageHeader title="Organization not found" />
        <Alert variant="error">This organization doesn&rsquo;t exist.</Alert>
        <Link to="/admin" className="mt-4 inline-block text-sm font-medium text-deskly-600 hover:text-deskly-700">
          &larr; Back to organizations
        </Link>
      </AppShell>
    );
  }

  return (
    <AppShell navItems={adminNavItems}>
      <Link to="/admin" className="mb-4 inline-block text-sm font-medium text-deskly-600 hover:text-deskly-700">
        &larr; Back to organizations
      </Link>

      {error ? (
        <div className="mb-4">
          <Alert variant="error">{error}</Alert>
        </div>
      ) : null}
      {devInviteLink ? (
        <div className="mb-4">
          <InviteLinkNotice link={devInviteLink} heading="User created." />
        </div>
      ) : null}

      {!org ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : (
        <>
          <PageHeader
            title={org.name}
            subtitle={`${org.slug} · ${org.plan} plan`}
            actions={
              <>
                {statusBadge(org)}
                <Button
                  variant="secondary"
                  onClick={() => void handleToggleSuspension()}
                  isLoading={isTogglingSuspension}
                >
                  {org.suspended ? "Resume organization" : "Suspend organization"}
                </Button>
              </>
            }
          />

          <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
            <div className="flex flex-col gap-4">
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
                  <h2 className="text-sm font-semibold text-slate-700">Users</h2>
                  <Button onClick={() => setIsCreateOpen(true)}>Create user</Button>
                </div>
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Email</th>
                      <th className="px-5 py-3">Role</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {org.users.map((user) => (
                      <tr key={user.id}>
                        <td className="px-5 py-3 text-slate-900">{user.email}</td>
                        <td className="px-5 py-3">
                          <select
                            aria-label={`Role for ${user.email}`}
                            value={user.role}
                            onChange={(e) => void handleRoleChange(user.id, e.target.value as OrgRole)}
                            className="w-32 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 outline-none transition focus:border-deskly-500 focus:ring-2 focus:ring-deskly-500/40"
                          >
                            <option value="OWNER">Owner</option>
                            <option value="AGENT">Agent</option>
                          </select>
                        </td>
                        <td className="px-5 py-3">
                          {user.suspended ? <Badge variant="danger">Suspended</Badge> : <Badge variant="success">Active</Badge>}
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex justify-end gap-2">
                            <Button
                              variant="secondary"
                              className="px-3 py-1.5"
                              aria-label={`${user.suspended ? "Resume" : "Suspend"} ${user.email}`}
                              onClick={() => void handleToggleUserSuspension(user)}
                            >
                              {user.suspended ? "Resume" : "Suspend"}
                            </Button>
                            <Button
                              variant="danger"
                              className="px-3 py-1.5"
                              aria-label={`Delete ${user.email}`}
                              onClick={() => setUserToDelete(user)}
                            >
                              Delete
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {org.users.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-5 py-6 text-center text-slate-400">
                          No users yet.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <h2 className="border-b border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700">
                  Pending invites
                </h2>
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Email</th>
                      <th className="px-5 py-3">Role</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invites.map((invite) => (
                      <tr key={invite.id}>
                        <td className="px-5 py-3 text-slate-900">{invite.email}</td>
                        <td className="px-5 py-3">
                          <Badge variant="neutral">{invite.role}</Badge>
                        </td>
                        <td className="px-5 py-3">
                          {invite.expired ? <Badge variant="warning">Expired</Badge> : <Badge variant="success">Pending</Badge>}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <Button
                            variant="secondary"
                            className="px-3 py-1.5"
                            aria-label={`Cancel invite for ${invite.email}`}
                            onClick={() => void handleCancelInvite(invite.id)}
                          >
                            Cancel invite
                          </Button>
                        </td>
                      </tr>
                    ))}
                    {invites.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-5 py-6 text-center text-slate-400">
                          No pending invites.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-700">Plan &amp; billing</h2>
              <dl className="flex flex-col gap-1.5 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate-500">Plan</dt>
                  <dd className="font-medium text-slate-900">{org.plan}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Billing state</dt>
                  <dd className="font-medium text-slate-900">{org.subscriptionStatus}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Stripe</dt>
                  <dd className="font-medium text-slate-900">{org.stripeSubscriptionId ? "Subscribed" : "None"}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Seats</dt>
                  <dd className="font-medium text-slate-900">
                    {org.users.length} / {org.seatLimit}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">AI drafts this month</dt>
                  <dd className="font-medium text-slate-900">
                    {org.aiDraftsUsedThisMonth} / {org.aiDraftLimit}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">AI cost this month (est.)</dt>
                  <dd className="font-medium text-slate-900">{formatMicroUsd(org.aiCostThisMonthMicroUsd)}</dd>
                </div>
              </dl>
              <div className="flex gap-2">
                <Button variant="secondary" className="flex-1" disabled={org.plan === "FREE"} onClick={() => void handleSetPlan("FREE")}>
                  Set Free
                </Button>
                <Button variant="secondary" className="flex-1" disabled={org.plan === "PRO"} onClick={() => void handleSetPlan("PRO")}>
                  Set Pro
                </Button>
              </div>
              <p className="text-xs text-slate-400">Setting a plan applies its standard limits. It doesn&rsquo;t touch Stripe.</p>
              <h2 className="mt-3 border-t border-slate-100 pt-3 text-sm font-semibold text-slate-700">Plan limits</h2>
              <TextField
                label="Seat limit"
                type="number"
                min={1}
                value={seatLimitInput}
                onChange={(e) => setSeatLimitInput(e.target.value)}
              />
              <TextField
                label="AI drafts / month"
                type="number"
                min={0}
                value={aiDraftLimitInput}
                onChange={(e) => setAiDraftLimitInput(e.target.value)}
              />
              <Button onClick={() => void handleSaveLimits()} isLoading={isSavingLimits} className="mt-1 w-full">
                Save limits
              </Button>
            </div>
          </div>
        </>
      )}

      {userToDelete ? (
        <ConfirmDialog
          title="Delete user"
          confirmLabel="Delete user"
          variant="danger"
          isLoading={isDeletingUser}
          onConfirm={() => void handleConfirmDeleteUser()}
          onCancel={() => setUserToDelete(null)}
        >
          <p>
            Permanently delete <strong className="text-slate-900">{userToDelete.email}</strong>? They will be signed out at once and
            their seat is freed. Tickets and comments they wrote stay, shown as a deleted user. This cannot be undone.
          </p>
        </ConfirmDialog>
      ) : null}

      {isCreateOpen && id ? (
        <Modal title="Create user" onClose={() => setIsCreateOpen(false)}>
          <AdminCreateUserForm
            accessToken={accessToken}
            organizationId={id}
            onCreated={(result) => {
              setIsCreateOpen(false);
              setDevInviteLink(result.devInviteLink ?? null);
              load();
            }}
          />
        </Modal>
      ) : null}
    </AppShell>
  );
}
