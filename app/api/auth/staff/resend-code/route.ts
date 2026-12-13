import { NextResponse, type NextRequest } from "next/server"
import { getStaffRow, getStaffUser } from "@/lib/admin/db"
import { isSameOrigin } from "@/lib/admin/guard"
import { StaffLoginError, resendStaffChallenge } from "@/lib/admin/login-code"
import { STAFF_MFA_COOKIE, readMfaToken } from "@/lib/admin/session"

const noStore = { "Cache-Control": "private, no-store" }

export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ success: false, message: "Forbidden" }, { status: 403, headers: noStore })
  }
  const pending = readMfaToken(req.cookies.get(STAFF_MFA_COOKIE)?.value)
  if (!pending) {
    return NextResponse.json(
      { success: false, message: "This sign-in has expired. Sign in again.", code: "expired" },
      { status: 401, headers: noStore },
    )
  }

  try {
    const [user, staff] = await Promise.all([getStaffUser(pending.userId), getStaffRow(pending.userId)])
    if (!user || user.role !== "admin" || user.is_deleted || !staff || staff.status !== "active") {
      return NextResponse.json(
        { success: false, message: "Staff access required", code: "forbidden" },
        { status: 403, headers: noStore },
      )
    }
    const cooldownSeconds = await resendStaffChallenge(user, pending.challengeId)
    return NextResponse.json({ success: true, cooldownSeconds }, { headers: noStore })
  } catch (err) {
    if (err instanceof StaffLoginError) {
      return NextResponse.json(
        { success: false, message: err.message, code: err.code, retryAfterSeconds: err.retryAfterSeconds },
        { status: err.status, headers: noStore },
      )
    }
    return NextResponse.json(
      { success: false, message: "Staff sign-in is temporarily unavailable", code: "unavailable" },
      { status: 503, headers: noStore },
    )
  }
}
