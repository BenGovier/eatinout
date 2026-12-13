import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { assertConversationId, getConversationDetail } from "@/lib/support/conversations"
import { json, withSupportAdmin } from "@/lib/support/http"
import { recoverInboundMessage } from "@/lib/support/recovery"
import { getResendInboundClient } from "@/lib/support/resend-inbound"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string }> }

/** Re-fetches an incompletely stored inbound email from Resend. Safe to call repeatedly. */
async function POST_handler(req: NextRequest, { params }: Context) {
  const { id } = await params
  return withSupportAdmin(
    req,
    async ({ store }) => {
      assertConversationId(id)
      const result = await recoverInboundMessage(id, { store, resend: getResendInboundClient() })
      return json({ updatedFields: result.updatedFields, ...(await getConversationDetail(result.conversationId, store)) })
    },
    { mutation: true },
  )
}

export const POST = withAdminRoute(POST_handler)
