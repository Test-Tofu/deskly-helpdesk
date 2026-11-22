import { fetchWithAuth } from "./session.js";

export type TicketStatus = "OPEN" | "PENDING" | "RESOLVED" | "CLOSED";
export type TicketPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

export interface TicketUser {
  id: string;
  email: string;
  role: "OWNER" | "AGENT";
}

export interface TicketSummary {
  id: string;
  subject: string;
  status: TicketStatus;
  priority: TicketPriority;
  /** null once the platform admin has deleted the author; the ticket itself stays. */
  createdBy: TicketUser | null;
  assignedTo: TicketUser | null;
  commentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TicketComment {
  id: string;
  body: string;
  isAiDraft: boolean;
  /** null once the platform admin has deleted the author; the comment itself stays. */
  author: TicketUser | null;
  createdAt: string;
}

export interface TicketDetail extends TicketSummary {
  description: string;
  comments: TicketComment[];
}

/** Thrown by every function below on a non-2xx response, carrying the status so callers can branch (e.g. 404 vs 400). */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function authedFetch(path: string, accessToken: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchWithAuth(path, init, accessToken);
  } catch {
    throw new ApiError(0, "Could not reach the server. Is the backend running?");
  }

  const body = await res.json().catch(() => ({}) as Record<string, unknown>);
  if (!res.ok) {
    throw new ApiError(res.status, typeof body.error === "string" ? body.error : "Request failed");
  }
  return body;
}

export interface ListTicketsFilters {
  status?: TicketStatus;
  priority?: TicketPriority;
  assigneeUserId?: string;
  unassigned?: boolean;
  search?: string;
  /** ISO timestamps; created-at window [from, to). */
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export async function listTickets(
  accessToken: string,
  filters: ListTicketsFilters = {}
): Promise<{ tickets: TicketSummary[]; total: number }> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const query = params.toString();
  const body = (await authedFetch(`/tickets${query ? `?${query}` : ""}`, accessToken)) as {
    tickets: TicketSummary[];
    total: number;
  };
  return body;
}

export async function getTicket(accessToken: string, id: string): Promise<TicketDetail> {
  const body = (await authedFetch(`/tickets/${id}`, accessToken)) as { ticket: TicketDetail };
  return body.ticket;
}

export interface CreateTicketInput {
  subject: string;
  description?: string;
  priority?: TicketPriority;
  assigneeUserId?: string | null;
}

export async function createTicket(accessToken: string, input: CreateTicketInput): Promise<TicketSummary> {
  const body = (await authedFetch("/tickets", accessToken, { method: "POST", body: JSON.stringify(input) })) as {
    ticket: TicketSummary;
  };
  return body.ticket;
}

export interface UpdateTicketInput {
  subject?: string;
  description?: string;
  status?: TicketStatus;
  priority?: TicketPriority;
  assigneeUserId?: string | null;
}

/**
 * What PATCH /tickets/:id actually returns: the ticket fields, but NOT its
 * comments or commentCount (backend/src/tickets/routes.ts). Typed as such so
 * a caller can't mistake it for a full TicketDetail and drop the comments.
 */
export type TicketUpdateResult = Omit<TicketDetail, "comments" | "commentCount">;

export async function updateTicket(accessToken: string, id: string, input: UpdateTicketInput): Promise<TicketUpdateResult> {
  const body = (await authedFetch(`/tickets/${id}`, accessToken, { method: "PATCH", body: JSON.stringify(input) })) as {
    ticket: TicketUpdateResult;
  };
  return body.ticket;
}

export async function listAssignableUsers(accessToken: string): Promise<TicketUser[]> {
  const body = (await authedFetch("/tickets/assignable-users", accessToken)) as { users: TicketUser[] };
  return body.users;
}

export async function addComment(accessToken: string, ticketId: string, text: string): Promise<TicketComment> {
  const body = (await authedFetch(`/tickets/${ticketId}/comments`, accessToken, {
    method: "POST",
    body: JSON.stringify({ body: text })
  })) as { comment: TicketComment };
  return body.comment;
}

export interface DraftResult {
  draft: string;
  /** Drafts this organization has used this month, including this one. */
  used: number;
  limit: number;
}

/** Asks the backend for a suggested reply. Returns text only; nothing is posted until the agent submits it as a comment. */
export async function generateDraft(accessToken: string, ticketId: string): Promise<DraftResult> {
  return (await authedFetch(`/tickets/${ticketId}/draft`, accessToken, { method: "POST" })) as DraftResult;
}
