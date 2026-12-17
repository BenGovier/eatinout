import type { NextRequest } from "next/server"
import { verifyAdminToken } from "@/lib/auth-admin"
import { SupportError, SupportNotReadyError } from "@/lib/support/errors"
import type { SupportStore } from "@/lib/support/store"
import type { SupportUser } from "@/lib/support/types"

export interface SupportAdmin {
  id: string
  name: string
  email: string | null
}

export function displayName(user: Pick<SupportUser, "first_name" | "last_name" | "email">): string {
  return [user.first_name, user.last_name].filter(Boolean).join(" ").trim() || user.email || "Admin"
}

/**
 * Admin-only gate for every support route. The JWT proves who is asking; the database check
 * rejects admins who have since been demoted or deleted while their token is still valid.
 */
export async function requireSupportAdmin(req: NextRequest, store: SupportStore): Promise<SupportAdmin> {
  // auth-admin falls back to a hard-coded secret when JWT_SECRET is unset; never trust that here.
  if (!process.env.JWT_SECRET?.trim()) throw new SupportNotReadyError("JWT_SECRET is not configured")

  const result = await verifyAdminToken(req)
  if (!result.success || !result.userId) throw new SupportError(401, "unauthorized")

  const user = await store.getUser(String(result.userId))
  if (!user || user.role !== "admin" || user.is_deleted) throw new SupportError(403, "forbidden")

  return { id: user.id, name: displayName(user), email: user.email }
}

/**
 * The auth cookie is SameSite=Lax, which still allows some cross-site requests, so state-changing
 * routes also require the browser to confirm the request came from this site.
 */
export function assertSameOrigin(req: NextRequest) {
  const origin = req.headers.get("origin")
  if (!origin) {
    if (req.headers.get("sec-fetch-site") === "same-origin") return
    throw new SupportError(403, "cross_origin_request")
  }

  let originHost: string
  try {
    originHost = new URL(origin).host
  } catch {
    throw new SupportError(403, "cross_origin_request")
  }

  const allowedHosts = [new URL(req.url).host, req.headers.get("x-forwarded-host"), req.headers.get("host")]
  if (!allowedHosts.includes(originHost)) throw new SupportError(403, "cross_origin_request")
}
