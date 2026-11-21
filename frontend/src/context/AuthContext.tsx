import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getMe, logout as apiLogout, type LoginSuccess } from "../lib/api.js";
import {
  saveSession,
  loadSession,
  clearSession,
  saveOrganization,
  loadOrganization,
  type CachedOrganization
} from "../lib/tokens.js";

export interface AuthUser {
  id: string;
  email: string;
  role: "OWNER" | "ADMIN" | "AGENT";
  organizationId: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  organization: CachedOrganization | null;
  /** True only while the initial "do we have a still-valid session" check runs. */
  isLoadingInitialSession: boolean;
  applyLogin: (result: LoginSuccess) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [organization, setOrganization] = useState<CachedOrganization | null>(null);
  const [isLoadingInitialSession, setIsLoadingInitialSession] = useState(true);

  // On first load, if a token was persisted from a previous visit, verify
  // it still works (GET /me) before treating the user as logged in — an
  // access token from days ago is almost certainly expired (15 min TTL,
  // see backend/src/auth/jwt.ts), and showing a stale "logged in" state
  // that then 401s on the first real request is worse than asking again.
  useEffect(() => {
    let cancelled = false;

    async function restore() {
      const session = loadSession();
      if (!session) {
        setIsLoadingInitialSession(false);
        return;
      }
      const result = await getMe(session.accessToken);
      if (cancelled) return;
      if (result.status === "ok") {
        setUser(result.data.user);
        setOrganization(loadOrganization());
      } else {
        clearSession();
      }
      setIsLoadingInitialSession(false);
    }

    void restore();
    return () => {
      cancelled = true;
    };
  }, []);

  const applyLogin = useCallback((result: LoginSuccess) => {
    saveSession({ accessToken: result.accessToken, refreshToken: result.refreshToken });
    saveOrganization(result.organization);
    setUser({ ...result.user, organizationId: result.organization.id });
    setOrganization(result.organization);
  }, []);

  const logout = useCallback(async () => {
    const session = loadSession();
    clearSession();
    setUser(null);
    setOrganization(null);
    if (session) {
      await apiLogout(session.refreshToken);
    }
  }, []);

  const value = useMemo(
    () => ({ user, organization, isLoadingInitialSession, applyLogin, logout }),
    [user, organization, isLoadingInitialSession, applyLogin, logout]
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
