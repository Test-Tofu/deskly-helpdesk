import { useState, type FormEvent } from "react";
import { createInvite, type Invite } from "../lib/invites.js";
import { TextField } from "./TextField.js";
import { Button } from "./Button.js";
import { Alert } from "./Alert.js";

interface InviteTeammateFormProps {
  accessToken: string;
  onInvited: (result: { invite: Invite; devInviteLink?: string }) => void;
}

/** Always invites as AGENT — OWNER is never self-service for a tenant owner (decision #11); only the platform admin can grant it. No role picker, since there's nothing else to offer. */
export function InviteTeammateForm({ accessToken, onInvited }: InviteTeammateFormProps) {
  const [email, setEmail] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await createInvite(accessToken, { email });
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
      <Button type="submit" isLoading={isSubmitting} className="mt-1 w-full">
        Send invite
      </Button>
    </form>
  );
}
