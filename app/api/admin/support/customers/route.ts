import type { NextRequest } from "next/server"
import { searchCustomers } from "@/lib/support/customers"
import { json, withSupportAdmin } from "@/lib/support/http"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  return withSupportAdmin(req, async ({ store }) => json(await searchCustomers(req.nextUrl.searchParams.get("q"), store)))
}
