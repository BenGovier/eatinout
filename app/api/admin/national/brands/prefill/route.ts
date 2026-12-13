import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { NextResponse, type NextRequest } from "next/server"
import { verifyAdminToken } from "@/lib/auth-admin"
import { fetchWebsiteDetails, PREFILL_MESSAGES } from "@/lib/national/website-prefill"

export const dynamic = "force-dynamic"

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" }

async function POST_handler(req: NextRequest) {
  const admin = await verifyAdminToken(req)
  if (!admin.success || !admin.userId) {
    const forbidden = admin.message === "Unauthorized - Not an admin"
    return NextResponse.json(
      { success: false, message: forbidden ? "Forbidden" : "Unauthorized" },
      { status: forbidden ? 403 : 401, headers: NO_STORE },
    )
  }

  const body = (await req.json().catch(() => null)) as { website_url?: unknown } | null
  const url = typeof body?.website_url === "string" ? body.website_url.slice(0, 2048) : ""
  const result = await fetchWebsiteDetails(url)
  if (!result.ok) {
    return NextResponse.json(
      { success: false, code: result.code, message: PREFILL_MESSAGES[result.code], errors: { website_url: PREFILL_MESSAGES[result.code] } },
      { status: 422, headers: NO_STORE },
    )
  }
  return NextResponse.json({ success: true, details: result.details }, { headers: NO_STORE })
}

export const POST = withAdminRoute(POST_handler)
