import { Link } from "react-router-dom";
import type { TicketSummary } from "../lib/tickets.js";
import { Badge } from "./Badge.js";
import { PRIORITY_BADGE_VARIANT, PRIORITY_LABEL } from "../lib/ticketDisplay.js";

function initials(email: string): string {
  return email.slice(0, 2).toUpperCase();
}

export function TicketCard({ ticket }: { ticket: TicketSummary }) {
  return (
    <Link
      to={`/tickets/${ticket.id}`}
      className="block rounded-lg border border-slate-200 bg-white p-3 shadow-sm transition hover:border-deskly-300 hover:shadow-md"
    >
      <p className="text-sm font-medium leading-snug text-slate-900">{ticket.subject}</p>
      <div className="mt-3 flex items-center justify-between">
        <Badge variant={PRIORITY_BADGE_VARIANT[ticket.priority]}>{PRIORITY_LABEL[ticket.priority]}</Badge>
        <div className="flex items-center gap-2">
          {ticket.commentCount > 0 ? (
            <span className="flex items-center gap-1 text-xs text-slate-400">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="h-3.5 w-3.5">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M21 12c0 4.4-4 8-9 8a9.7 9.7 0 0 1-3.2-.5L3 21l1.6-4.3A8 8 0 0 1 3 12c0-4.4 4-8 9-8s9 3.6 9 8Z"
                />
              </svg>
              {ticket.commentCount}
            </span>
          ) : null}
          {ticket.assignedTo ? (
            <span
              title={ticket.assignedTo.email}
              className="flex h-6 w-6 items-center justify-center rounded-full bg-deskly-100 text-[10px] font-semibold text-deskly-700"
            >
              {initials(ticket.assignedTo.email)}
            </span>
          ) : (
            <span
              title="Unassigned"
              className="flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-slate-300 text-[10px] text-slate-400"
            >
              —
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
