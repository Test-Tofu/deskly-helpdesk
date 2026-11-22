import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppErrorBoundary } from "./AppErrorBoundary.js";
import * as sentry from "../lib/sentry.js";

vi.mock("../lib/sentry.js", async () => {
  const actual = await vi.importActual<typeof sentry>("../lib/sentry.js");
  return { ...actual, captureUiError: vi.fn(), isSentryEnabled: vi.fn(() => false) };
});

function Boom(): never {
  throw new Error("render crash");
}

describe("<AppErrorBoundary />", () => {
  beforeEach(() => {
    vi.mocked(sentry.captureUiError).mockReset();
    vi.mocked(sentry.isSentryEnabled).mockReturnValue(false);
    // React logs the caught error; keep the test output readable.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("renders its children when nothing is wrong", () => {
    render(
      <AppErrorBoundary>
        <p>all fine</p>
      </AppErrorBoundary>
    );
    expect(screen.getByText("all fine")).toBeInTheDocument();
    expect(sentry.captureUiError).not.toHaveBeenCalled();
  });

  it("replaces a crashing tree with a clear message instead of a blank page, and reports the crash", () => {
    render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.getByRole("button", { name: /back to the app/i })).toBeInTheDocument();
    expect(sentry.captureUiError).toHaveBeenCalledTimes(1);
    const [error, componentStack] = vi.mocked(sentry.captureUiError).mock.calls[0]!;
    expect((error as Error).message).toBe("render crash");
    expect(typeof componentStack).toBe("string");
  });

  it("says the crash was reported only when error reporting is actually on", () => {
    const { unmount } = render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(/has been reported/);
    unmount();

    vi.mocked(sentry.isSentryEnabled).mockReturnValue(true);
    render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/has been reported/);
  });

  it("the button sends the user back to the app root", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>
    );

    await userEvent.setup().click(screen.getByRole("button", { name: /back to the app/i }));

    expect(assign).toHaveBeenCalledWith("/");
    vi.unstubAllGlobals();
  });
});
