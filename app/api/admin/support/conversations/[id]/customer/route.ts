import type { NextRequest } from "next/server"
import { getCustomerPanel, linkCustomer, unlinkCustomer } from "@/lib/support/customers"
import { SupportError } from "@/lib/support/errors"
import { json, withSupportAdmin } from "@/lib/support/http"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string }> }

async function readBody(req: NextRequest) {
  return req.json().catch(() => {
    throw new SupportError(400, "invalid_json")
  })
}

export async function GET(req: NextRequest, { params }: Context) {
  const { id } = await params
  return withSupportAdmin(req, async ({ store }) => json(await getCustomerPanel(id, store)))
}

export async function POST(req: NextRequest, { params }: Context) {
  const { id } = await params
  return withSupportAdmin(
    req,
    async ({ admin, store }) => json(await linkCustomer(id, await readBody(req), admin, store)),
    { mutation: true },
  )
}

export async function DELETE(req: NextRequest, { params }: Context) {
  const { id } = await params
  return withSupportAdmin(
    req,
    async ({ admin, store }) => json(await unlinkCustomer(id, await readBody(req), admin, store)),
    { mutation: true },
  )
}
