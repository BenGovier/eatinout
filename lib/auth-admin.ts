import { adminRequestContext } from "@/lib/admin/activity"
import { checkPolicy, resolveStaffRequest, type CookieReader as GuardCookieReader } from "@/lib/admin/guard"
import { resolveApiPolicy } from "@/lib/admin/route-policy"

export { getJwtSecret } from "@/lib/admin/session"

type CookieReader = GuardCookieReader & { url?: string; method?: string }

export const ADMIN_AUTH_UNAVAILABLE_MESSAGE = "Unauthorized - Authentication unavailable"

export type AdminAuthResult =
  | { success: true; userId: string; role: "admin"; message?: undefined }
  | { success: false; message: string; userId?: undefined; role?: undefined }

/**
 * Kept for the existing admin routes. Inside withAdminRoute it reuses the identity and permission check
 * already performed. Called anywhere else it performs the full staff check, including the module
 * permission for the request path.
 */
export async function verifyAdminToken(req: CookieReader): Promise<AdminAuthResult> {
  const context = adminRequestContext.getStore()
  if (context) return { success: true, userId: context.identity.userId, role: "admin" }

  try {
    const result = await resolveStaffRequest(req)
    if (!result.ok) {
      if (result.code === "not_configured") console.error("Admin auth unavailable: JWT_SECRET is not configured")
      if (result.code === "unavailable") console.error("Admin auth unavailable")
      return { success: false, message: result.status === 403 && result.code !== "not_admin" ? "Unauthorized - Not an admin" : result.message }
    }

    if (req.url && req.method) {
      const url = new URL(req.url)
      const decision = checkPolicy(result.identity, resolveApiPolicy(req.method, url.pathname, url.searchParams))
      if (!decision.allowed) return { success: false, message: "Unauthorized - Not an admin" }
    }

    return { success: true, userId: result.identity.userId, role: "admin" }
  } catch (error) {
    console.error("Auth verification error:", error instanceof Error ? error.message : "unknown")
    return { success: false, message: "An error occurred" }
  }
}

export async function verifyAdminAuth(req: CookieReader) {
  return await verifyAdminToken(req)
}
