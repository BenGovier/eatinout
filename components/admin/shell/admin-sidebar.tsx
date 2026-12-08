"use client"

import { PanelLeftClose, PanelLeftOpen } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { AdminLogo } from "./admin-logo"
import { AdminNav } from "./admin-nav"

type AdminSidebarProps = {
  collapsed: boolean
  onToggleCollapsed: () => void
}

export function AdminSidebar({ collapsed, onToggleCollapsed }: AdminSidebarProps) {
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar"
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose

  const toggle = (
    <button
      type="button"
      onClick={onToggleCollapsed}
      aria-label={toggleLabel}
      aria-expanded={!collapsed}
      aria-controls="admin-sidebar"
      className={cn(
        "flex h-9 w-full items-center gap-3 rounded-md px-3 text-sm font-medium text-admin-sidebar-foreground outline-none transition-colors",
        "hover:bg-admin-sidebar-accent/60 hover:text-admin-sidebar-active focus-visible:ring-2 focus-visible:ring-admin-sidebar-ring",
        collapsed && "justify-center px-0",
      )}
    >
      <ToggleIcon aria-hidden className="size-4 shrink-0" />
      <span className={collapsed ? "sr-only" : undefined}>Collapse</span>
    </button>
  )

  return (
    <aside
      id="admin-sidebar"
      aria-label="Admin sidebar"
      className="fixed inset-y-0 left-0 z-40 hidden w-[var(--admin-sidebar-width)] flex-col border-r border-admin-sidebar-border bg-admin-sidebar text-admin-sidebar-foreground transition-[width] duration-200 ease-out motion-reduce:transition-none md:flex"
    >
      <div
        className={cn(
          "flex h-[var(--admin-topbar-height)] shrink-0 items-center border-b border-admin-sidebar-border",
          collapsed ? "justify-center px-2" : "px-5",
        )}
      >
        <AdminLogo collapsed={collapsed} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-4">
        <AdminNav collapsed={collapsed} />
      </div>

      <div className="shrink-0 border-t border-admin-sidebar-border p-3">
        {collapsed ? (
          <Tooltip>
            <TooltipTrigger asChild>{toggle}</TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              {toggleLabel}
            </TooltipContent>
          </Tooltip>
        ) : (
          toggle
        )}
      </div>
    </aside>
  )
}
