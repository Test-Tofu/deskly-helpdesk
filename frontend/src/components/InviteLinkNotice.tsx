import { useState } from "react";
import { Alert } from "./Alert.js";
import { Button } from "./Button.js";

interface InviteLinkNoticeProps {
  link: string;
  /** "Invite created." / "User created." */
  heading: string;
}

/**
 * Shown after an invite is created. There is no email service, so the link IS
 * the invitation: the person who created it sends it (chat, text, anything).
 * The invitee opens it, chooses their own password, and signs in with the email
 * the invite was made for. Nobody is ever sent a password.
 *
 * Only a hash of the token is stored, so this link cannot be shown again later.
 */
export function InviteLinkNotice({ link, heading }: InviteLinkNoticeProps) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <Alert variant="info">
      <p className="font-medium">{heading} Send them this link (it is shown once):</p>
      <p className="mt-1 break-all font-mono text-xs">{link}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" className="px-3 py-1.5" onClick={() => void copy()}>
          Copy link
        </Button>
        {copied === "yes" ? <span className="text-xs">Copied.</span> : null}
        {copied === "failed" ? <span className="text-xs">Could not copy: select the link above and copy it by hand.</span> : null}
      </div>
      <p className="mt-2 text-xs">
        They open it, choose their own password, and sign in with their email. No email is sent. If you lose the link, cancel the invite and
        create a new one.
      </p>
    </Alert>
  );
}
