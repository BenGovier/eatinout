import { NextResponse } from "next/server"
import { getStaffRow, getStaffSession, getStaffUser, isStaffSchemaReady } from "./db"
import { isEnforcementActive } from "./enforcement"
import { hasCapability, hasModuleAccess, type ModuleKey, type PermissionLevel } from "./permissions"
import type { RoutePolicy } from "./route-policy"
import { failure, resolveStaffToken, type GuardDeps, type ResolveResult, type StaffIdentity } from "./session"

export const liveGuardDeps: GuardDeps = {
  schemaReady: isStaffSchemaReady,
  getUser: getStaffUser,
  getStaff: getStaffRow,
  getSession: getStaffSession,
  enforcementActive: isEnforcementActive,
}

export type CookieReader =
  | { cookies: { get(name: string): { value: string } | undefined } }
  | { headers: Headers; cookies?: undefined }

export function readCookie(req: CookieReader, name: string): string | undefined {
  if (req.cookies && typeof req.cookies.get === "function") return req.cookies.get(name)?.value
  const header = "headers" in req ? req.headers?.get?.("cookie") : null
  if (!header) return undefined
  for (const part of header.split(";")) {
    const index = part.indexOf("=")
    if (index > 0 && part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim())
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

let testGuardDeps: GuardDeps | null = null

/** Lets unit tests supply user/staff lookups without a database. Never called by application code. */
export function setGuardDepsForTesting(deps: GuardDeps | null) {
  testGuardDeps = deps
}

export function resolveStaffRequest(req: CookieReader, deps: GuardDeps = testGuardDeps ?? liveGuardDeps): Promise<ResolveResult> {
  return resolveStaffToken(readCookie(req, "auth_token"), deps)
}

export type PolicyDecision = { allowed: true } | { allowed: false; reason: string }

/** Unknown paths (policy null) are Super Admin only, so a new route is never open by accident. */
export function checkPolicy(identity: StaffIdentity, policy: RoutePolicy | null): PolicyDecision {
  const permissions = identity.permissions
  if (permissions.isSuperAdmin) return { allowed: true }
  if (!policy || policy.target === "team") return { allowed: false, reason: "Super Admin access required" }
  if (policy.target !== "any_staff" && !hasModuleAccess(permissions, policy.target, policy.level)) {
    return {
      allowed: false,
      reason: policy.level === "manage" ? "You have view-only access to this area" : "You don't have access to this area",
    }
  }
  if (policy.capability && !hasCapability(permissions, policy.capability)) {
    return { allowed: false, reason: "This action needs extra permission from a Super Admin" }
  }
  return { allowed: true }
}

export function failureResponse(result: Extract<ResolveResult, { ok: false }>) {
  const status = result.status
  const message = status === 403 && result.code === "not_admin" ? "Forbidden - Admin access required" : result.message
  return NextResponse.json(
    { success: false, message, code: result.code },
    { status, headers: { "Cache-Control": "private, no-store" } },
  )
}

export function forbiddenResponse(reason: string) {
  return NextResponse.json(
    { success: false, message: `Forbidden - ${reason}`, code: "forbidden" },
    { status: 403, headers: { "Cache-Control": "private, no-store" } },
  )
}

/** The auth cookie is SameSite=Lax, so state-changing staff requests must also come from this site. */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin")
  if (!origin) {
    const site = req.headers.get("sec-fetch-site")
    // Non-browser clients send neither header; browsers always send one of them on cross-site writes.
    return site === null || site === "same-origin" || site === "none"
  }
  try {
    const originHost = new URL(origin).host
    const allowed = [new URL(req.url).host, req.headers.get("x-forwarded-host"), req.headers.get("host")]
    return allowed.includes(originHost)
  } catch {
    return false
  }
}

/** For shared routes outside /api/admin that also accept admin tokens. Returns a response when denied. */
export async function staffModuleDenied(
  req: CookieReader,
  moduleKey: ModuleKey,
  level: Exclude<PermissionLevel, "none">,
): Promise<Response | null> {
  const result = await resolveStaffRequest(req)
  if (!result.ok) return failureResponse(result)
  if (!hasModuleAccess(result.identity.permissions, moduleKey, level)) {
    return forbiddenResponse(level === "manage" ? "You have view-only access to this area" : "You don't have access to this area")
  }
  return null
}

export { failure }
