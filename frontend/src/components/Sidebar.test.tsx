import type { ComponentProps } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { Sidebar, dashboardNavItems, adminNavItems } from "./Sidebar.js";
import * as api from "../lib/api.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return {
    ...actual,
    getMe: vi.fn(),
    pingAdminSession: vi.fn(),
    logoutTenant: vi.fn(),
    logoutAdmin: vi.fn()
  };
});

function renderSidebar(props: Partial<ComponentProps<typeof Sidebar>> = {}) {
  return render(
    <AuthProvider>
      <MemoryRouter>
        <Sidebar navItems={dashboardNavItems} {...props} />
      </MemoryRouter>
    </AuthProvider>
  );
}

describe("<Sidebar />", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(api.logoutTenant).mockReset();
    vi.mocked(api.logoutAdmin).mockReset();
  });

  it("renders the logo and app title at the top", () => {
    renderSidebar();
    expect(screen.getByText("Deskly")).toBeInTheDocument();
  });

  it("renders every provided nav item as a link", () => {
    renderSidebar({ navItems: dashboardNavItems });
    expect(screen.getByRole("link", { name: /dashboard/i })).toHaveAttribute("href", "/");
  });

  it("renders admin nav items when given the admin set", () => {
    renderSidebar({ navItems: adminNavItems });
    expect(screen.getByRole("link", { name: /organizations/i })).toHaveAttribute("href", "/admin");
  });

  it("shows the Admin link above Settings when showAdminLink is true", () => {
    renderSidebar({ showAdminLink: true });
    const adminLink = screen.getByRole("link", { name: /^admin$/i });
    const settingsLink = screen.getByRole("link", { name: /settings/i });
    expect(adminLink).toHaveAttribute("href", "/admin");
    expect(adminLink.compareDocumentPosition(settingsLink) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("hides the Admin link when showAdminLink is false (the default)", () => {
    renderSidebar();
    expect(screen.queryByRole("link", { name: /^admin$/i })).not.toBeInTheDocument();
  });

  it("always renders a Settings link", () => {
    renderSidebar();
    expect(screen.getByRole("link", { name: /settings/i })).toHaveAttribute("href", "/settings");
  });

  it("renders a Log out button, separated from Settings by a divider, at the very bottom", () => {
    renderSidebar();
    const logoutButton = screen.getByRole("button", { name: /log out/i });
    const settingsLink = screen.getByRole("link", { name: /settings/i });
    // Log out comes after Settings in document order...
    expect(settingsLink.compareDocumentPosition(logoutButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // ...and the two are in different list containers (the divider is a
    // border on the Log out button's own wrapper, not shared with the nav list).
    expect(logoutButton.closest("ul")).toBeNull();
  });

  it("clicking Log out calls logoutTenant with the stored refresh token", async () => {
    localStorage.setItem("deskly_access_token", "a");
    localStorage.setItem("deskly_refresh_token", "refresh-xyz");
    localStorage.setItem("deskly_account_kind", "tenant");
    vi.mocked(api.getMe).mockResolvedValue({
      status: "ok",
      data: { user: { id: "u1", email: "x@y.test", role: "OWNER", organizationId: "o1" } }
    });

    renderSidebar();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /log out/i }));

    expect(api.logoutTenant).toHaveBeenCalledWith("refresh-xyz");
  });
});
