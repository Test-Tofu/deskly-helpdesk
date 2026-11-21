import { useAuth } from "../context/AuthContext.js";
import { Button } from "../components/Button.js";

/**
 * Deliberately minimal — proves the login flow actually works end to end
 * (token issued, stored, and accepted by GET /me) rather than building out
 * the real ticket dashboard, which is a separate, not-yet-requested feature.
 */
export function DashboardPage() {
  const { user, organization, logout } = useAuth();

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-white px-4">
      <h1 className="text-2xl font-semibold text-deskly-700">Deskly</h1>
      <div className="w-full max-w-sm rounded-lg border border-slate-200 p-5 text-center shadow-sm">
        <p className="text-slate-700">
          Signed in as <span className="font-medium">{user?.email}</span>
        </p>
        <p className="mt-1 text-sm text-slate-500">
          Role: {user?.role} {organization ? `· ${organization.name}` : null}
        </p>
        <Button variant="secondary" className="mt-4 w-full" onClick={() => void logout()}>
          Log out
        </Button>
      </div>
      <p className="text-sm text-slate-400">Tickets, invites, and AI drafts land in future features.</p>
    </div>
  );
}
