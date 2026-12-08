import type { NextRequest } from "next/server"
import { listAssignableAdmins } from "@/lib/support/conversations"
import { json, withSupportAdmin } from "@/lib/support/http"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  return withSupportAdmin(req, async ({ store }) => json({ admins: await listAssignableAdmins(store) }))
}
