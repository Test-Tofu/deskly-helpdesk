import { useEffect, useState, type FormEvent } from "react";
import { createTicket, listAssignableUsers, type TicketSummary, type TicketUser, type TicketPriority } from "../lib/tickets.js";
import { PRIORITY_ORDER, PRIORITY_LABEL } from "../lib/ticketDisplay.js";
import { TextField } from "./TextField.js";
import { TextArea } from "./TextArea.js";
import { Select } from "./Select.js";
import { Button } from "./Button.js";
import { Alert } from "./Alert.js";

interface NewTicketFormProps {
  accessToken: string;
  onCreated: (ticket: TicketSummary) => void;
}

export function NewTicketForm({ accessToken, onCreated }: NewTicketFormProps) {
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TicketPriority>("MEDIUM");
  const [assigneeUserId, setAssigneeUserId] = useState("");
  const [users, setUsers] = useState<TicketUser[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAssignableUsers(accessToken)
      .then(setUsers)
      .catch(() => {
        // Non-fatal: the assignee field just falls back to "Unassigned only".
      });
  }, [accessToken]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setIsSubmitting(true);
    setError(null);
    try {
      const ticket = await createTicket(accessToken, {
        subject,
        description: description || undefined,
        priority,
        assigneeUserId: assigneeUserId || null
      });
      onCreated(ticket);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the ticket.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <TextField label="Subject" required value={subject} onChange={(e) => setSubject(e.target.value)} autoFocus />
      <TextArea
        label="Description"
        rows={3}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Optional"
      />
      <div className="grid grid-cols-2 gap-3">
        <Select label="Priority" value={priority} onChange={(e) => setPriority(e.target.value as TicketPriority)}>
          {PRIORITY_ORDER.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]}
            </option>
          ))}
        </Select>
        <Select label="Assignee" value={assigneeUserId} onChange={(e) => setAssigneeUserId(e.target.value)}>
          <option value="">Unassigned</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.email}
            </option>
          ))}
        </Select>
      </div>
      <Button type="submit" isLoading={isSubmitting} className="mt-1 w-full">
        Create ticket
      </Button>
    </form>
  );
}
