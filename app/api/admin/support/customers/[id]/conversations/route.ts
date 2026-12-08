import type { NextRequest } from "next/server"
import { getCustomerSupportHistory } from "@/lib/support/customers"
import { json, withSupportAdmin } from "@/lib/support/http"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Context) {
  const { id } = await params
  return withSupportAdmin(req, async ({ store }) => json(await getCustomerSupportHistory(id, store)))
}
