import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  getMe,
  logoutTenant,
  pingAdminSession,
  logoutAdmin,
  type LoginSuccess,
  type AdminLoginSuccess
} from "../lib/api.js";
import { refreshSession, SESSION_EXPIRED_EVENT } from "../lib/session.js";
import {
  saveSession,
  loadSession,
  clearSession,
  saveOrganization,
  loadOrganization,
  type CachedOrganization,
  type AccountKind
} from "../lib/tokens.js";

export interface AuthUser {
  id: string;
  email: string;
  role: "OWNER" | "AGENT";
  organizationId: string;
}

export interface AdminAccount {
  id: string;
  email: string;
}

interface AuthContextValue {
  /** Which of the two separate backend auth systems is active, if any. */
  accountKind: AccountKind | null;
  user: AuthUser | null;
  organization: CachedOrganization | null;
  admin: AdminAccount | null;
  /** True only while the initial "do we have a still-valid session" check runs. */
  isLoadingInitialSession: boolean;
  applyTenantLogin: (result: LoginSuccess) => void;
  applyAdminLogin: (result: AdminLoginSuccess) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [accountKind, setAccountKind] = useState<AccountKind | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [organization, setOrganization] = useState<CachedOrganization | null>(null);
  const [admin, setAdmin] = useState<AdminAccount | null>(null);
  const [isLoadingInitialSession, setIsLoadingInitialSession] = useState(true);

  // On first load, if a token was persisted from a previous visit, verify
  // it still works before treating anyone as logged in — access tokens
  // have a 15 min TTL (see backend/src/auth/jwt.ts), so a stale one is
  // almost certainly expired, and showing a stale "logged in" state that
  // then 401s on the first real request is worse than asking again.
  // Which check to run depends on the stored `kind` — a tenant token and
  // an admin token are verified completely differently (see docs/decisions.md #1).
  useEffect(() => {
    let cancelled = false;

    async function restore() {
      const session = loadSession();
      if (!session) {
        setIsLoadingInitialSession(false);
        return;
      }

      if (session.kind === "tenant") {
        let result = await getMe(session.accessToken);
        // A reload after 15 minutes means the stored access token is stale but the
        // refresh token is usually still good: renew silently instead of signing out.
        if (result.status === "unauthorized" && (await refreshSession()) === "ok") {
          result = await getMe(loadSession()?.accessToken ?? session.accessToken);
        }
        if (cancelled) return;
        if (result.status === "ok") {
          setAccountKind("tenant");
          setUser(result.data.user);
          setOrganization(loadOrganization());
        } else {
          clearSession();
        }
      } else {
        let result = await pingAdminSession(session.accessToken);
        if (result.status === "unauthorized" && (await refreshSession()) === "ok") {
          result = await pingAdminSession(loadSession()?.accessToken ?? session.accessToken);
        }
        if (cancelled) return;
        if (result.status === "ok") {
          setAccountKind("admin");
          // The access token doesn't carry the admin's email, and there's
          // no GET /admin/me to fetch it from — acceptable gap for a
          // minimal admin landing page that only needs to prove the
          // session works, tracked in docs/decisions.md.
          setAdmin({ id: "", email: "" });
        } else {
          clearSession();
        }
      }
      setIsLoadingInitialSession(false);
    }

    void restore();
    return () => {
      cancelled = true;
    };
  }, []);

  // lib/session.ts fires this when a refresh was REJECTED (the session is
  // truly over, e.g. a revoked refresh token or a password change on another
  // device). Tokens are already cleared there; reset UI state so RequireAuth
  // redirects to /login. No server logout call: the tokens are already dead.
  useEffect(() => {
    function onSessionExpired() {
      setAccountKind(null);
      setUser(null);
      setOrganization(null);
      setAdmin(null);
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
  }, []);

  const applyTenantLogin = useCallback((result: LoginSuccess) => {
    saveSession({ accessToken: result.accessToken, refreshToken: result.refreshToken, kind: "tenant" });
    saveOrganization(result.organization);
    setAccountKind("tenant");
    setUser({ ...result.user, organizationId: result.organization.id });
    setOrganization(result.organization);
    setAdmin(null);
  }, []);

  const applyAdminLogin = useCallback((result: AdminLoginSuccess) => {
    saveSession({ accessToken: result.accessToken, refreshToken: result.refreshToken, kind: "admin" });
    setAccountKind("admin");
    setAdmin(result.admin);
    setUser(null);
    setOrganization(null);
  }, []);

  const logout = useCallback(async () => {
    const session = loadSession();
    const kind = accountKind;
    clearSession();
    setAccountKind(null);
    setUser(null);
    setOrganization(null);
    setAdmin(null);
    if (session) {
      if (kind === "admin") {
        await logoutAdmin(session.refreshToken);
      } else {
        await logoutTenant(session.refreshToken);
      }
    }
  }, [accountKind]);

  const value = useMemo(
    () => ({
      accountKind,
      user,
      organization,
      admin,
      isLoadingInitialSession,
      applyTenantLogin,
      applyAdminLogin,
      logout
    }),
    [accountKind, user, organization, admin, isLoadingInitialSession, applyTenantLogin, applyAdminLogin, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth() must be used inside <AuthProvider>");
  }
  return ctx;
}
