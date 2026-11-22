import { describeError } from "../lib/errors.js";
import { useState, type FormEvent } from "react";
import { createOrganizationInvite, type AdminInvite, type OrgRole } from "../lib/admin.js";
import { TextField } from "./TextField.js";
import { Select } from "./Select.js";
import { Button } from "./Button.js";
import { Alert } from "./Alert.js";

interface AdminCreateUserFormProps {
  accessToken: string;
  organizationId: string;
  onCreated: (result: { invite: AdminInvite; devInviteLink?: string }) => void;
}

/**
 * The platform admin's version of "invite a teammate" — unlike the
 * tenant-owner flow (InviteTeammateForm.tsx), OWNER is offered too: the
 * admin is the platform's highest authority and can grant an org's
 * highest role, which a tenant owner can never grant to someone else
 * (see docs/decisions.md).
 */
export function AdminCreateUserForm({ accessToken, organizationId, onCreated }: AdminCreateUserFormProps) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrgRole>("AGENT");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await createOrganizationInvite(accessToken, organizationId, { email, role });
      onCreated(result);
    } catch (err) {
      setError(describeError(err, "Could not create this user."));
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
      <Select label="Role" value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
        <option value="AGENT">Agent</option>
        <option value="OWNER">Owner</option>
      </Select>
      <Button type="submit" isLoading={isSubmitting} className="mt-1 w-full">
        Create user
      </Button>
    </form>
  );
}
