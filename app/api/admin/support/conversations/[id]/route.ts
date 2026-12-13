import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { assertConversationId, getConversationDetail, updateConversation } from "@/lib/support/conversations"
import { SupportError } from "@/lib/support/errors"
import { json, withSupportAdmin } from "@/lib/support/http"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string }> }

async function GET_handler(req: NextRequest, { params }: Context) {
  const { id } = await params
  return withSupportAdmin(req, async ({ store }) => {
    const detail = await getConversationDetail(id, store)
    if (req.nextUrl.searchParams.get("markRead") === "1" && detail.conversation.unreadCount > 0) {
      await store.markRead(id)
      detail.conversation.unreadCount = 0
    }
    return json(detail)
  })
}

async function PATCH_handler(req: NextRequest, { params }: Context) {
  const { id } = await params
  return withSupportAdmin(
    req,
    async ({ admin, store }) => {
      assertConversationId(id)
      const body = await req.json().catch(() => {
        throw new SupportError(400, "invalid_json")
      })
      return json(await updateConversation(id, body, admin, store))
    },
    { mutation: true },
  )
}

export const GET = withAdminRoute(GET_handler)
export const PATCH = withAdminRoute(PATCH_handler)
