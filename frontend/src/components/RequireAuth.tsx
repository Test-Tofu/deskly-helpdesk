import type { ReactElement } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.js";

export function RequireAuth({ children }: { children: ReactElement }) {
  const { user, isLoadingInitialSession } = useAuth();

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

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return children;
}
