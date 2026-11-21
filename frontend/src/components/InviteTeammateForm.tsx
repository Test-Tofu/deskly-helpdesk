import { useState, type FormEvent } from "react";
import { createInvite, type Invite, type InvitableRole } from "../lib/invites.js";
import { TextField } from "./TextField.js";
import { Select } from "./Select.js";
import { Button } from "./Button.js";
import { Alert } from "./Alert.js";

interface InviteTeammateFormProps {
  accessToken: string;
  /** OWNER can invite ADMIN or AGENT; ADMIN can only invite AGENT (backend-enforced too — this just avoids offering a choice that'll 403). */
  canInviteAdmins: boolean;
  onInvited: (result: { invite: Invite; devInviteLink?: string }) => void;
}

export function InviteTeammateForm({ accessToken, canInviteAdmins, onInvited }: InviteTeammateFormProps) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InvitableRole>("AGENT");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await createInvite(accessToken, { email, role });
      onInvited(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the invite.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <TextField
        type="email"
        label="Email"
        required
        autoFocus
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Select label="Role" value={role} onChange={(e) => setRole(e.target.value as InvitableRole)}>
        <option value="AGENT">Agent</option>
        {canInviteAdmins ? <option value="ADMIN">Admin</option> : null}
      </Select>
      <Button type="submit" isLoading={isSubmitting} className="mt-1 w-full">
        Send invite
      </Button>
    </form>
  );
}
