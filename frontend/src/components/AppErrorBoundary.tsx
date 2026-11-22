import { Component, type ErrorInfo, type ReactNode } from "react";
import { captureUiError, isSentryEnabled } from "../lib/sentry.js";

interface State {
  hasError: boolean;
}

/**
 * Last line of defense for a render crash. Without it, one thrown error in any
 * component unmounts the whole app and the user sees a blank white page (it
 * happened: a ticket page crashed on a missing comments array). Now the user
 * gets a clear message and a way back, and the crash is reported if Sentry is on.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    captureUiError(error, info.componentStack ?? undefined);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div role="alert" className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-xl font-semibold text-slate-900">Something went wrong</h1>
          <p className="mt-2 text-sm text-slate-600">
            This page hit an unexpected error{isSentryEnabled() ? " and it has been reported" : ""}. Reloading usually fixes it.
          </p>
          <button
            type="button"
            onClick={() => window.location.assign("/")}
            className="mt-6 inline-flex items-center justify-center rounded-lg bg-deskly-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-deskly-700"
          >
            Back to the app
          </button>
        </div>
      </div>
    );
  }
}
