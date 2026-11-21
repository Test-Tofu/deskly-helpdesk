import type { ReactNode } from "react";
import { Sidebar, type SidebarNavItem } from "./Sidebar.js";

interface AppShellProps {
  navItems: SidebarNavItem[];
  children: ReactNode;
}

/**
 * Sidebar + content area, shared by every page behind a login. The content
 * area gets a light gray backdrop (slate-50) so white cards inside it read
 * as distinct surfaces instead of blending into a flat white page.
 */
export function AppShell({ navItems, children }: AppShellProps) {
  return (
    <div className="flex min-h-screen bg-slate-50">
      <Sidebar navItems={navItems} />
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-6xl px-8 py-8">{children}</div>
      </main>
    </div>
  );
}
