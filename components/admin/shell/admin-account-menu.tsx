"use client"

import { useRef } from "react"
import { ChevronDown } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SignOutButton } from "@/components/sign-out-button"

type AdminAccountMenuProps = {
  firstName?: string
  lastName?: string
  email: string
}

function getInitials(name: string, email: string) {
  const source = name || email
  const parts = source.split(/[\s@.]+/).filter(Boolean)
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "A"
}

export function AdminAccountMenu({ firstName = "", lastName = "", email }: AdminAccountMenuProps) {
  const name = `${firstName} ${lastName}`.trim()
  const displayName = name || email
  const signOutRef = useRef<HTMLSpanElement>(null)
  const signOutStarted = useRef(false)

  // The shared SignOutButton owns the sign-out flow. Pointer events are disabled on it so the menu
  // item is the only activation target, and selecting the item (mouse or keyboard) runs that flow once.
  const handleSignOut = (event: Event) => {
    event.preventDefault()
    if (signOutStarted.current) return
    signOutStarted.current = true
    signOutRef.current?.querySelector<HTMLElement>('[role="button"]')?.click()
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Account menu for ${displayName}`}
          className="flex items-center gap-2 rounded-md p-1 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring lg:pr-2"
        >
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-admin-sidebar text-xs font-semibold text-admin-sidebar-active"
          >
            {getInitials(name, email)}
          </span>
          <span className="hidden min-w-0 flex-col text-left lg:flex">
            <span className="max-w-40 truncate text-sm font-medium leading-tight text-foreground">{displayName}</span>
            <span className="text-xs leading-tight text-muted-foreground">Administrator</span>
          </span>
          <ChevronDown aria-hidden className="hidden size-4 text-muted-foreground lg:block" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-64">
        <DropdownMenuLabel className="flex flex-col gap-0.5 font-normal">
          <span className="truncate text-sm font-medium text-foreground">{displayName}</span>
          <span className="truncate text-sm text-muted-foreground">{email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={handleSignOut} className="cursor-pointer">
          <span ref={signOutRef} className="pointer-events-none w-full">
            <SignOutButton />
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
