import type { NextRequest } from "next/server"
import { listConversations } from "@/lib/support/conversations"
import { json, withSupportAdmin } from "@/lib/support/http"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  return withSupportAdmin(req, async ({ admin, store }) =>
    json(await listConversations(req.nextUrl.searchParams, admin, store)),
  )
}
