import type { ComponentType, SVGProps } from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../context/AuthContext.js";
import { HomeIcon, ShieldIcon, GearIcon, LogoutIcon, TicketIcon, UsersIcon, CreditCardIcon, AlertIcon, SparkleIcon, MailIcon } from "./icons.js";

export interface SidebarNavItem {
  label: string;
  path: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
}

interface SidebarProps {
  /** The "normal pages" section at the top — different per account kind (see AppShell.tsx). */
  navItems: SidebarNavItem[];
}

const navLinkClass = (isActive: boolean) =>
  `group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
    isActive ? "bg-deskly-600 text-white shadow-sm" : "text-slate-300 hover:bg-white/5 hover:text-white"
  }`;

/**
 * Shared by both the tenant and admin shells (see AppShell.tsx). There is
 * deliberately NO "Admin" link here, for either account kind — a customer
 * account must never see so much as a hint that an admin portal exists to
 * try credentials against, and the admin shell is already on /admin, so
 * a link to itself would just be noise. See docs/decisions.md #6.
 */
export function Sidebar({ navItems }: SidebarProps) {
  const { logout } = useAuth();

  return (
    // sticky + h-screen: the window itself scrolls on long pages (Settings,
    // ticket detail), so a plain h-screen sidebar scrolled away with the page
    // and left the rest of the column empty. Pinned to the viewport instead.
    <nav
      aria-label="Main navigation"
      className="sticky top-0 flex h-screen w-64 shrink-0 flex-col self-start overflow-y-auto bg-slate-900 px-4 py-6 text-slate-300"
    >
      {/* Logo + app title */}
      <div className="mb-8 flex items-center gap-2.5 px-1">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-deskly-500 text-base font-bold text-white shadow-sm">
          D
        </span>
        <span className="text-lg font-semibold tracking-tight text-white">Deskly</span>
      </div>

      {/* Normal pages */}
      <ul className="flex flex-col gap-1">
        {navItems.map((item) => (
          <li key={item.path}>
            {/* `end` only for "/" — otherwise it would never match a nested
                route like /tickets/:id, and "/" alone would need `end` to
                avoid matching every route as a prefix. */}
            <NavLink to={item.path} end={item.path === "/" || item.path === "/admin"} className={({ isActive }) => navLinkClass(isActive)}>
              <item.icon className="h-5 w-5 opacity-80 group-hover:opacity-100" aria-hidden="true" />
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>

      {/* Spacer pushes the account section to the bottom of the sidebar. */}
      <div className="flex-1" />

      <ul className="flex flex-col gap-1 border-t border-white/10 pt-3">
        <li>
          <NavLink to="/settings" className={({ isActive }) => navLinkClass(isActive)}>
            <GearIcon className="h-5 w-5 opacity-80 group-hover:opacity-100" aria-hidden="true" />
            Settings
          </NavLink>
        </li>
      </ul>

      <div className="mt-3 border-t border-white/10 pt-3">
        <button
          type="button"
          onClick={() => void logout()}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-300 transition-colors hover:bg-white/5 hover:text-white"
        >
          <LogoutIcon className="h-5 w-5 opacity-80 group-hover:opacity-100" aria-hidden="true" />
          Log out
        </button>
      </div>
    </nav>
  );
}

export const dashboardNavItems: SidebarNavItem[] = [
  // Extend this list as more tenant-facing pages land — one entry per
  // page, in the order they should appear.
  { label: "Dashboard", path: "/", icon: HomeIcon },
  { label: "Tickets", path: "/tickets", icon: TicketIcon },
  { label: "Team", path: "/team", icon: UsersIcon },
  { label: "Plan & Billing", path: "/billing", icon: CreditCardIcon }
];

export const adminNavItems: SidebarNavItem[] = [
  { label: "Organizations", path: "/admin", icon: ShieldIcon },
  { label: "Users", path: "/admin/users", icon: UsersIcon },
  { label: "Errors", path: "/admin/errors", icon: AlertIcon },
  { label: "Messages", path: "/admin/messages", icon: MailIcon },
  { label: "AI settings", path: "/admin/ai-settings", icon: SparkleIcon }
];
