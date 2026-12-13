"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { adminNavGroups, findActiveNavItem, type AdminNavItem } from "./nav-config"
import { canSeeHref, useStaff } from "./staff-context"

type AdminNavProps = {
  collapsed?: boolean
  onNavigate?: () => void
}

export function AdminNav({ collapsed = false, onNavigate }: AdminNavProps) {
  const pathname = usePathname() ?? ""
  const activeHref = findActiveNavItem(pathname)?.item.href
  const staff = useStaff()
  const visibleGroups = adminNavGroups
    .map((group) => ({ ...group, items: group.items.filter((item) => canSeeHref(staff, item.href)) }))
    .filter((group) => group.items.length > 0)

  return (
    <nav aria-label="Admin" className="flex flex-col gap-5">
      {visibleGroups.map((group, index) => {
        const labelId = `admin-nav-group-${index}`
        return (
          <div key={group.label} role="group" aria-labelledby={labelId} className="flex flex-col gap-1">
            <p
              id={labelId}
              className={cn(
                collapsed
                  ? "sr-only"
                  : "px-3 pb-1 text-xs font-medium uppercase tracking-wider text-admin-sidebar-muted",
              )}
            >
              {group.label}
            </p>
            {collapsed && index > 0 ? (
              <div aria-hidden className="mx-3 mb-1 h-px bg-admin-sidebar-border" />
            ) : null}
            <ul className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <li key={item.href}>
                  <AdminNavLink
                    item={item}
                    active={item.href === activeHref}
                    collapsed={collapsed}
                    onNavigate={onNavigate}
                  />
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </nav>
  )
}

type AdminNavLinkProps = {
  item: AdminNavItem
  active: boolean
  collapsed: boolean
  onNavigate?: () => void
}

function AdminNavLink({ item, active, collapsed, onNavigate }: AdminNavLinkProps) {
  const Icon = item.icon
  const link = (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      onClick={onNavigate}
      className={cn(
        "relative flex h-9 items-center gap-3 rounded-md px-3 text-sm font-medium outline-none transition-colors",
        "focus-visible:ring-2 focus-visible:ring-admin-sidebar-ring",
        active
          ? "bg-admin-sidebar-accent text-admin-sidebar-active"
          : "text-admin-sidebar-foreground hover:bg-admin-sidebar-accent/60 hover:text-admin-sidebar-active",
        collapsed && "justify-center px-0",
      )}
    >
      {active ? (
        <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-admin-brand" />
      ) : null}
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className={collapsed ? "sr-only" : "truncate"}>{item.title}</span>
    </Link>
  )

  if (!collapsed) return link

  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {item.title}
      </TooltipContent>
    </Tooltip>
  )
}
