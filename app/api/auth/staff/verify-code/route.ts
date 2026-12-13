import { NextResponse, type NextRequest } from "next/server"
import { clientIp, getStaffRow, getStaffUser, hashIp } from "@/lib/admin/db"
import { isSameOrigin } from "@/lib/admin/guard"
import { StaffLoginError, createStaffSession, verifyStaffChallenge } from "@/lib/admin/login-code"
import { STAFF_MFA_COOKIE, STAFF_SESSION_SECONDS, readMfaToken, staffCookieOptions } from "@/lib/admin/session"

const noStore = { "Cache-Control": "private, no-store" }

function error(status: number, message: string, code: string) {
  return NextResponse.json({ success: false, message, code }, { status, headers: noStore })
}

export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) return error(403, "Forbidden", "cross_origin_request")

  const pending = readMfaToken(req.cookies.get(STAFF_MFA_COOKIE)?.value)
  if (!pending) return error(401, "This sign-in has expired. Sign in again.", "expired")

  let code: unknown
  try {
    code = (await req.json())?.code
  } catch {
    return error(400, "Enter the 6-digit code", "invalid_code")
  }
  if (typeof code !== "string") return error(400, "Enter the 6-digit code", "invalid_code")

  try {
    await verifyStaffChallenge(pending.userId, pending.challengeId, code.trim())

    // Re-check the account now: access may have been suspended while the code was in the inbox.
    const [user, staff] = await Promise.all([getStaffUser(pending.userId), getStaffRow(pending.userId)])
    if (!user || user.role !== "admin" || user.is_deleted) return error(403, "Staff access required", "not_admin")
    if (!staff) return error(403, "Your staff access hasn't been approved yet.", "not_approved")
    if (staff.status !== "active") return error(403, "Your staff access has been suspended.", "suspended")

    const session = await createStaffSession(user, staff, {
      ipHash: hashIp(clientIp(req.headers)),
      userAgent: req.headers.get("user-agent"),
    })

    const response = NextResponse.json(
      {
        message: "Login successful",
        role: "admin",
        email: user.email,
        userId: user.id,
        firstName: user.first_name ?? "",
        lastName: user.last_name ?? "",
        restaurantId: null,
        subscriptionStatus: "inactive",
        isTrialing: false,
        sessionExpiresAt: session.expiresAt,
      },
      { headers: noStore },
    )
    response.cookies.set({ name: "auth_token", value: session.token, ...staffCookieOptions(STAFF_SESSION_SECONDS) })
    response.cookies.set({ name: "user_role", value: "admin", path: "/", sameSite: "lax", maxAge: STAFF_SESSION_SECONDS })
    response.cookies.set({ name: STAFF_MFA_COOKIE, value: "", path: "/", maxAge: 0 })
    return response
  } catch (err) {
    if (err instanceof StaffLoginError) {
      const response = error(err.status, err.message, err.code)
      if (err.code === "expired" || err.code === "too_many_attempts") {
        response.cookies.set({ name: STAFF_MFA_COOKIE, value: "", path: "/", maxAge: 0 })
      }
      return response
    }
    console.error("Staff code verification failed:", err instanceof Error ? err.message : "unknown")
    return error(503, "Staff sign-in is temporarily unavailable", "unavailable")
  }
}
