import type { ReactNode } from "react";
import { Sidebar, type SidebarNavItem } from "./Sidebar.js";

interface AppShellProps {
  navItems: SidebarNavItem[];
  showAdminLink?: boolean;
  children: ReactNode;
}

/** Sidebar + content area, shared by every page behind a login. */
export function AppShell({ navItems, showAdminLink, children }: AppShellProps) {
  return (
    <div className="flex min-h-screen bg-white">
      <Sidebar navItems={navItems} showAdminLink={showAdminLink} />
      <main className="flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
