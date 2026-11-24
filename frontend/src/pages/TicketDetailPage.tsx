import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useParams, Link } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { Button } from "../components/Button.js";
import { TextArea } from "../components/TextArea.js";
import { Select } from "../components/Select.js";
import { Alert } from "../components/Alert.js";
import { Badge } from "../components/Badge.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { dashboardNavItems } from "../components/Sidebar.js";
import {
  getTicket,
  updateTicket,
  addComment,
  listAssignableUsers,
  generateDraft,
  ApiError,
  type TicketDetail,
  type TicketUser,
  type TicketStatus,
  type TicketPriority
} from "../lib/tickets.js";
import { STATUS_COLUMNS, PRIORITY_ORDER, PRIORITY_LABEL, PRIORITY_BADGE_VARIANT } from "../lib/ticketDisplay.js";
import { getBillingPlan } from "../lib/billing.js";
import { loadSession } from "../lib/tokens.js";

const DELETED_USER = "Deleted user";

function initials(email: string): string {
  return email.slice(0, 2).toUpperCase();
}

export function TicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const accessToken = loadSession()?.accessToken ?? "";

  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<TicketUser[]>([]);
  const [commentBody, setCommentBody] = useState("");
  const [isPostingComment, setIsPostingComment] = useState(false);
  const [isDrafting, setIsDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftUsage, setDraftUsage] = useState<{ used: number; limit: number; model?: string } | null>(null);
  const [isDraftConfirmOpen, setIsDraftConfirmOpen] = useState(false);

  const load = useCallback(() => {
    if (!id) return;
    getTicket(accessToken, id)
      .then(setTicket)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setError(err instanceof Error ? err.message : "Could not load this ticket.");
        }
      });
  }, [accessToken, id]);

  useEffect(() => {
    load();
    listAssignableUsers(accessToken)
      .then(setUsers)
      .catch(() => {
        // Non-fatal — the assignee selector just shows fewer options.
      });
  }, [load, accessToken]);

  async function handleFieldChange(patch: { status?: TicketStatus; priority?: TicketPriority; assigneeUserId?: string | null }) {
    if (!id) return;
    try {
      const updated = await updateTicket(accessToken, id, patch);
      // The PATCH response has no comments: merge it over the loaded ticket
      // instead of replacing it, or the comment thread disappears (and
      // rendering it crashes the page).
      setTicket((prev) => (prev ? { ...prev, ...updated } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the ticket.");
    }
  }

  // The draft only fills the comment box. A person reads and edits it, and
  // nothing is posted until they press Comment. Existing text is kept.
  // Each draft spends one of the organization's monthly drafts and sends this
  // ticket's text to the AI provider, so ask first. The usage line is a
  // best-effort fetch: the dialog works without it.
  function openDraftConfirm() {
    setIsDraftConfirmOpen(true);
    getBillingPlan(accessToken)
      .then((plan) => setDraftUsage({ used: plan.aiDraftsUsedThisMonth, limit: plan.aiDraftLimit, model: plan.aiModel }))
      .catch(() => {
        // Not fatal: confirm without the usage numbers.
      });
  }

  async function handleDraft() {
    if (!id) return;
    setIsDraftConfirmOpen(false);
    setIsDrafting(true);
    setDraftError(null);
    try {
      const result = await generateDraft(accessToken, id);
      setCommentBody((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${result.draft}` : result.draft));
      setDraftUsage((prev) => ({ used: result.used, limit: result.limit, model: prev?.model }));
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : "Could not generate a draft.");
    } finally {
      setIsDrafting(false);
    }
  }

  async function handleAddComment(event: FormEvent) {
    event.preventDefault();
    if (!id || !commentBody.trim()) return;
    setIsPostingComment(true);
    try {
      await addComment(accessToken, id, commentBody);
      setCommentBody("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not post the comment.");
    } finally {
      setIsPostingComment(false);
    }
  }

  if (notFound) {
    return (
      <AppShell navItems={dashboardNavItems}>
        <PageHeader title="Ticket not found" />
        <Alert variant="error">
          This ticket doesn&rsquo;t exist, or it belongs to a different organization than the one you&rsquo;re signed
          in to.
        </Alert>
        <Link to="/tickets" className="mt-4 inline-block text-sm font-medium text-deskly-600 hover:text-deskly-700">
          &larr; Back to tickets
        </Link>
      </AppShell>
    );
  }

  return (
    <AppShell navItems={dashboardNavItems}>
      <Link to="/tickets" className="mb-4 inline-block text-sm font-medium text-deskly-600 hover:text-deskly-700">
        &larr; Back to tickets
      </Link>

      {error ? (
        <div className="mb-4">
          <Alert variant="error">{error}</Alert>
        </div>
      ) : null}

      {!ticket ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
          <div className="flex flex-col gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex items-start justify-between gap-4">
                <h1 className="text-xl font-semibold text-slate-900">{ticket.subject}</h1>
                <Badge variant={PRIORITY_BADGE_VARIANT[ticket.priority]}>{PRIORITY_LABEL[ticket.priority]}</Badge>
              </div>
              <p className="mt-3 whitespace-pre-wrap text-base leading-relaxed text-slate-700">
                {ticket.description || <span className="text-slate-400">No description.</span>}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="mb-3 text-sm font-semibold text-slate-700">
                Comments {ticket.comments.length > 0 ? `(${ticket.comments.length})` : ""}
              </h2>
              <div className="flex flex-col gap-4">
                {ticket.comments.map((comment) => (
                  <div key={comment.id} className="flex gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-deskly-100 text-xs font-semibold text-deskly-700">
                      {initials(comment.author?.email ?? DELETED_USER)}
                    </span>
                    <div className="flex-1 rounded-lg bg-slate-50 px-3 py-2">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-slate-700">{comment.author?.email ?? DELETED_USER}</span>
                        <span className="text-xs text-slate-400">{new Date(comment.createdAt).toLocaleString()}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-base leading-relaxed text-slate-700">{comment.body}</p>
                    </div>
                  </div>
                ))}
                {ticket.comments.length === 0 ? <p className="text-sm text-slate-400">No comments yet.</p> : null}
              </div>

              <form onSubmit={handleAddComment} className="mt-4 flex flex-col gap-2">
                <TextArea
                  label="Add a comment"
                  rows={10}
                  autoGrow
                  textareaClassName="min-h-[16rem] max-h-[70vh] resize-y text-base leading-relaxed"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                />
                {draftError ? <Alert variant="error">{draftError}</Alert> : null}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Button type="button" variant="secondary" isLoading={isDrafting} onClick={openDraftConfirm}>
                      Draft reply with AI
                    </Button>
                    {draftUsage ? (
                      <span className="text-xs text-slate-400">
                        {draftUsage.used} of {draftUsage.limit} AI drafts used this month
                      </span>
                    ) : null}
                  </div>
                  <Button type="submit" isLoading={isPostingComment}>
                    Comment
                  </Button>
                </div>
              </form>
            </div>
          </div>

          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <Select
              label="Status"
              value={ticket.status}
              onChange={(e) => void handleFieldChange({ status: e.target.value as TicketStatus })}
            >
              {STATUS_COLUMNS.map((c) => (
                <option key={c.status} value={c.status}>
                  {c.label}
                </option>
              ))}
            </Select>
            <Select
              label="Priority"
              value={ticket.priority}
              onChange={(e) => void handleFieldChange({ priority: e.target.value as TicketPriority })}
            >
              {PRIORITY_ORDER.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </Select>
            <Select
              label="Assignee"
              value={ticket.assignedTo?.id ?? ""}
              onChange={(e) => void handleFieldChange({ assigneeUserId: e.target.value || null })}
            >
              <option value="">Unassigned</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.email}
                </option>
              ))}
            </Select>
            <dl className="mt-2 flex flex-col gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
              <div className="flex justify-between">
                <dt>Created by</dt>
                <dd className="font-medium text-slate-700">{ticket.createdBy?.email ?? DELETED_USER}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Created</dt>
                <dd>{new Date(ticket.createdAt).toLocaleDateString()}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Updated</dt>
                <dd>{new Date(ticket.updatedAt).toLocaleDateString()}</dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      {isDraftConfirmOpen ? (
        <ConfirmDialog
          title="Draft a reply with AI?"
          confirmLabel="Draft reply"
          onConfirm={() => void handleDraft()}
          onCancel={() => setIsDraftConfirmOpen(false)}
        >
          <p>
            The AI will write a suggested reply to this ticket. The ticket&rsquo;s subject, description and comments are sent to the AI
            provider to do this. Nothing is posted: you review and edit the draft first.
          </p>
          {draftUsage?.model ? (
            <p className="mt-3">
              Model: <span className="font-medium text-slate-700">{draftUsage.model}</span>
            </p>
          ) : null}
          <p className="mt-3 font-medium text-slate-700">
            This uses 1 of your organization&rsquo;s monthly AI drafts
            {draftUsage ? ` (${draftUsage.used} of ${draftUsage.limit} used so far)` : ""}.
          </p>
        </ConfirmDialog>
      ) : null}
    </AppShell>
  );
}
