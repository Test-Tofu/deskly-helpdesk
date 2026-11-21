import type { ReactElement } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.js";
import type { AccountKind } from "../lib/tokens.js";

/**
 * `kind` picks which of the two separate sessions this route needs — a
 * tenant session on an admin-only route (or vice versa) redirects to
 * /login exactly like having no session at all, since "logged in as the
 * wrong kind of account" isn't partial access, it's no access. `"any"`
 * (used by /settings, which both kinds can reach) only requires SOME
 * session to exist, tenant or admin.
 */
export function RequireAuth({ kind, children }: { kind: AccountKind | "any"; children: ReactElement }) {
  const { accountKind, isLoadingInitialSession } = useAuth();

  if (isLoadingInitialSession) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
        <span
          className="h-6 w-6 animate-spin rounded-full border-2 border-deskly-200 border-t-deskly-600"
          aria-hidden="true"
        />
      </div>
    );
  }

  const satisfied = kind === "any" ? accountKind !== null : accountKind === kind;
  if (!satisfied) {
    return <Navigate to="/login" replace />;
  }

  return children;
}
