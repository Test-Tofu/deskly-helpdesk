import type { ComponentType, SVGProps } from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../context/AuthContext.js";
import { HomeIcon, ShieldIcon, GearIcon, LogoutIcon } from "./icons.js";

export interface SidebarNavItem {
  label: string;
  path: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
}

interface SidebarProps {
  /** The "normal pages" section at the top — different per account kind (see AppShell.tsx). */
  navItems: SidebarNavItem[];
  /**
   * Shows the "Admin" shortcut above Settings. Only passed `true` from the
   * tenant shell — a link to the page you're already on is noise, so the
   * admin shell omits it. See docs/decisions.md.
   */
  showAdminLink?: boolean;
}

const navLinkClass = (isActive: boolean) =>
  `flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition ${
    isActive ? "bg-deskly-50 text-deskly-700" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
  }`;

export function Sidebar({ navItems, showAdminLink = false }: SidebarProps) {
  const { logout } = useAuth();

  return (
    <nav
      aria-label="Main navigation"
      className="flex h-screen w-60 flex-col border-r border-slate-200 bg-white px-3 py-4"
    >
      {/* Logo + app title */}
      <div className="mb-6 flex items-center gap-2 px-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-md bg-deskly-600 text-sm font-bold text-white">
          D
        </span>
        <span className="text-lg font-semibold text-deskly-700">Deskly</span>
      </div>

      {/* Normal pages */}
      <ul className="flex flex-col gap-1">
        {navItems.map((item) => (
          <li key={item.path}>
            <NavLink to={item.path} end className={({ isActive }) => navLinkClass(isActive)}>
              <item.icon className="h-5 w-5" aria-hidden="true" />
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>

      {/* Spacer pushes the account section to the bottom of the sidebar. */}
      <div className="flex-1" />

      <ul className="flex flex-col gap-1 border-t border-slate-200 pt-2">
        {showAdminLink ? (
          <li>
            <NavLink to="/admin" className={({ isActive }) => navLinkClass(isActive)}>
              <ShieldIcon className="h-5 w-5" aria-hidden="true" />
              Admin
            </NavLink>
          </li>
        ) : null}
        <li>
          <NavLink to="/settings" className={({ isActive }) => navLinkClass(isActive)}>
            <GearIcon className="h-5 w-5" aria-hidden="true" />
            Settings
          </NavLink>
        </li>
      </ul>

      <div className="mt-2 border-t border-slate-200 pt-2">
        <button
          type="button"
          onClick={() => void logout()}
          className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
        >
          <LogoutIcon className="h-5 w-5" aria-hidden="true" />
          Log out
        </button>
      </div>
    </nav>
  );
}

export const dashboardNavItems: SidebarNavItem[] = [
  // Extend this list as tenant-facing pages land (tickets, etc.) — one
  // entry per page, in the order they should appear.
  { label: "Dashboard", path: "/", icon: HomeIcon }
];

export const adminNavItems: SidebarNavItem[] = [
  // Extend as admin-panel pages land (plan limits, suspensions, errors).
  { label: "Organizations", path: "/admin", icon: ShieldIcon }
];
