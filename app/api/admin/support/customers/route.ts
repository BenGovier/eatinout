import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { searchCustomers } from "@/lib/support/customers"
import { json, withSupportAdmin } from "@/lib/support/http"

export const dynamic = "force-dynamic"

async function GET_handler(req: NextRequest) {
  return withSupportAdmin(req, async ({ store }) => json(await searchCustomers(req.nextUrl.searchParams.get("q"), store)))
}

export const GET = withAdminRoute(GET_handler)
