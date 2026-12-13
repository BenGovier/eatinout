"use client"

import { createContext, useContext, type ReactNode } from "react"
import { hasModuleAccess, type EffectivePermissions } from "@/lib/admin/permissions"
import { resolvePagePolicy } from "@/lib/admin/route-policy"

export type StaffSummary = {
  userId: string
  email: string
  firstName: string
  lastName: string
  roleName: string
  mode: "staff" | "legacy"
  isSharedAccount: boolean
  permissions: EffectivePermissions
}

const StaffContext = createContext<StaffSummary | null>(null)

export function StaffProvider({ staff, children }: { staff: StaffSummary; children: ReactNode }) {
  return <StaffContext.Provider value={staff}>{children}</StaffContext.Provider>
}

export function useStaff() {
  return useContext(StaffContext)
}

/** Sidebar visibility only; the server layouts and API wrapper are what actually enforce access. */
export function canSeeHref(staff: StaffSummary | null, href: string) {
  if (!staff) return false
  if (staff.permissions.isSuperAdmin) return true
  const target = resolvePagePolicy(href)
  if (!target || target === "team") return false
  if (target === "any_staff") return true
  return hasModuleAccess(staff.permissions, target, "view")
}
