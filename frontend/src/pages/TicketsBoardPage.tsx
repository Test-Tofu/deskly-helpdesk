import { useCallback, useEffect, useMemo, useState } from "react";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { Button } from "../components/Button.js";
import { Alert } from "../components/Alert.js";
import { Modal } from "../components/Modal.js";
import { NewTicketForm } from "../components/NewTicketForm.js";
import { TicketCard } from "../components/TicketCard.js";
import { dashboardNavItems } from "../components/Sidebar.js";
import { listTickets, type TicketSummary } from "../lib/tickets.js";
import { STATUS_COLUMNS } from "../lib/ticketDisplay.js";
import { loadSession } from "../lib/tokens.js";

/**
 * A Jira-style board: one column per status, cards you drag nowhere (no
 * drag-and-drop this round — status changes happen on the ticket detail
 * page) but can click through to. Tickets are fetched once per load/
 * search and grouped into columns client-side; fine at this team size
 * (limit defaults to 100 here, well above what a demo org will ever hit).
 */
export function TicketsBoardPage() {
  const [tickets, setTickets] = useState<TicketSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const accessToken = loadSession()?.accessToken ?? "";

  const load = useCallback(() => {
    setError(null);
    listTickets(accessToken, { limit: 100, search: search || undefined })
      .then((result) => setTickets(result.tickets))
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load tickets."));
  }, [accessToken, search]);

  useEffect(() => {
    load();
  }, [load]);

  const columns = useMemo(() => {
    const grouped = new Map(STATUS_COLUMNS.map((c) => [c.status, [] as TicketSummary[]]));
    for (const ticket of tickets ?? []) {
      grouped.get(ticket.status)?.push(ticket);
    }
    return grouped;
  }, [tickets]);

  return (
    <AppShell navItems={dashboardNavItems}>
      <PageHeader
        title="Tickets"
        subtitle="Scoped to your organization only — no one outside it can see these."
        actions={<Button onClick={() => setIsCreateOpen(true)}>New ticket</Button>}
      />

      <input
        type="search"
        placeholder="Search tickets…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="mb-4 w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-deskly-500 focus:ring-2 focus:ring-deskly-500/40"
      />

      {error ? <Alert variant="error">{error}</Alert> : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {STATUS_COLUMNS.map((column) => (
          <div key={column.status} className="flex flex-col gap-3 rounded-xl bg-slate-100 p-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-sm font-semibold text-slate-600">{column.label}</h2>
              <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-slate-500">
                {columns.get(column.status)?.length ?? 0}
              </span>
            </div>
            <div className="flex flex-col gap-2">
              {columns.get(column.status)?.map((ticket) => <TicketCard key={ticket.id} ticket={ticket} />)}
              {tickets && columns.get(column.status)?.length === 0 ? (
                <p className="px-1 text-xs text-slate-400">No tickets</p>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {isCreateOpen ? (
        <Modal title="New ticket" onClose={() => setIsCreateOpen(false)}>
          <NewTicketForm
            accessToken={accessToken}
            onCreated={() => {
              setIsCreateOpen(false);
              load();
            }}
          />
        </Modal>
      ) : null}
    </AppShell>
  );
}
