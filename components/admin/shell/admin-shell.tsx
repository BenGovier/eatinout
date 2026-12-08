"use client"

import { useEffect, useState, type ReactNode } from "react"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AdminSidebar } from "./admin-sidebar"
import { AdminTopbar } from "./admin-topbar"

const SIDEBAR_STORAGE_KEY = "eo-admin-sidebar-collapsed"

type AdminShellProps = {
  user: { firstName?: string; lastName?: string; email: string }
  children: ReactNode
}

function readCollapsedPreference() {
  if (typeof window === "undefined") return false
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

export function AdminShell({ user, children }: AdminShellProps) {
  const [collapsed, setCollapsed] = useState(readCollapsedPreference)

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0")
    } catch {
      // Storage can be unavailable (private mode); the preference simply isn't remembered.
    }
  }, [collapsed])

  return (
    <TooltipProvider delayDuration={150}>
      <div
        className="admin-theme min-h-dvh bg-admin-workspace text-foreground antialiased"
        data-sidebar-state={collapsed ? "collapsed" : "expanded"}
      >
        <a
          href="#admin-main"
          className="sr-only rounded-md bg-background px-3 py-2 text-sm font-medium text-foreground shadow-md focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[60] focus:outline-none focus:ring-2 focus:ring-ring"
        >
          Skip to content
        </a>

        <AdminSidebar collapsed={collapsed} onToggleCollapsed={() => setCollapsed((value) => !value)} />

        <div className="flex min-h-dvh min-w-0 flex-col transition-[padding] duration-200 ease-out motion-reduce:transition-none md:pl-[var(--admin-sidebar-width)]">
          <AdminTopbar firstName={user.firstName} lastName={user.lastName} email={user.email} />
          <main id="admin-main" tabIndex={-1} className="min-w-0 flex-1 overflow-x-clip p-[var(--admin-gutter)] outline-none">
            {children}
          </main>
        </div>
      </div>
    </TooltipProvider>
  )
}
