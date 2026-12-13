import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { checkPolicy, liveGuardDeps } from "./guard"
import { firstAccessibleModule, type ModuleKey } from "./permissions"
import type { PolicyTarget } from "./route-policy"
import { resolveStaffToken, type ResolveResult, type StaffIdentity } from "./session"

export const MODULE_HOME: Record<ModuleKey, string> = {
  dashboard: "/admin/dashboard",
  customers: "/admin/users",
  leads: "/admin/leads",
  support: "/admin/support",
  restaurants: "/admin/restaurants",
  areas: "/admin/areas",
  categories: "/admin/categories",
  tags: "/admin/tags",
  deals: "/admin/deals",
  national_review: "/admin/national/review",
  national_brands: "/admin/national/brands",
  national_performance: "/admin/national/performance",
  national_automation: "/admin/national/automation",
  carousels: "/admin/carousels",
  vouchers: "/admin/vouchers",
  redemptions: "/admin/redeemed-offer",
}

export type PageGateResult =
  | { status: "allowed"; identity: StaffIdentity }
  | { status: "denied"; identity: StaffIdentity; reason: string }
  | { status: "blocked"; title: string; message: string }

export async function resolveStaffPage(): Promise<ResolveResult> {
  const store = await cookies()
  return resolveStaffToken(store.get("auth_token")?.value, liveGuardDeps)
}

/**
 * Server-side page gate. Signed-out, expired and revoked sessions go to sign-in; non-staff go home.
 * Staff who are pending or suspended, or who lack the module, get a blocked/denied state instead of a redirect loop.
 */
export async function gateStaffPage(target: PolicyTarget): Promise<PageGateResult> {
  const result = await resolveStaffPage()

  if (!result.ok) {
    if (result.status === 401 && result.code !== "not_configured") redirect("/sign-in?next=/admin")
    if (result.code === "not_admin" || result.code === "not_admin_token") redirect("/")
    return {
      status: "blocked",
      title: result.code === "unavailable" || result.code === "not_configured" ? "Admin is temporarily unavailable" : "Access not available",
      message: result.message,
    }
  }

  const decision = checkPolicy(result.identity, { target, level: "view", log: false, template: "page" })
  if (decision.allowed) return { status: "allowed", identity: result.identity }

  if (target === "dashboard") {
    const fallback = firstAccessibleModule(result.identity.permissions)
    if (fallback && fallback !== "dashboard") redirect(MODULE_HOME[fallback])
  }
  return { status: "denied", identity: result.identity, reason: decision.reason }
}
