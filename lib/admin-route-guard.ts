import { NextResponse } from "next/server"
import { verifyAdminToken } from "@/lib/auth-admin"

type CookieReader = { cookies: { get(name: string): { value: string } | undefined } }

const NOT_ADMIN_MESSAGE = "Unauthorized - Not an admin"

/**
 * Returns a 401/403 response when the request is not from an administrator, or null when it may proceed.
 * 401: no session, invalid or expired token, or authentication unavailable.
 * 403: a valid session that does not belong to an administrator.
 */
export async function requireAdminResponse(req: CookieReader): Promise<NextResponse | null> {
  const result = await verifyAdminToken(req)
  if (result.success) return null

  if (result.message === NOT_ADMIN_MESSAGE) {
    return NextResponse.json(
      { success: false, message: "Forbidden - Admin access required" },
      { status: 403 },
    )
  }
  return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 })
}
