import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InviteLinkNotice } from "./InviteLinkNotice.js";

const LINK = "http://localhost:5173/accept-invite?token=abc123";

describe("<InviteLinkNotice />", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows the link, says it is shown once, and explains how the invitee gets in without email", () => {
    render(<InviteLinkNotice link={LINK} heading="Invite created." />);
    expect(screen.getByText(LINK)).toBeInTheDocument();
    expect(screen.getByText(/shown once/i)).toBeInTheDocument();
    expect(screen.getByText(/choose their own password/i)).toBeInTheDocument();
    expect(screen.getByText(/no email is sent/i)).toBeInTheDocument();
  });

  it("Copy link puts the exact link on the clipboard", async () => {
    const user = userEvent.setup();
    render(<InviteLinkNotice link={LINK} heading="Invite created." />);

    await user.click(screen.getByRole("button", { name: /copy link/i }));

    expect(await screen.findByText("Copied.")).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(LINK);
  });

  it("tells the user to copy by hand when the clipboard is blocked", async () => {
    const user = userEvent.setup();
    render(<InviteLinkNotice link={LINK} heading="Invite created." />);
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));

    await user.click(screen.getByRole("button", { name: /copy link/i }));

    expect(await screen.findByText(/could not copy/i)).toBeInTheDocument();
  });
});
