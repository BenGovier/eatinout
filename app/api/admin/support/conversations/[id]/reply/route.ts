import type { NextRequest } from "next/server"
import { sendViaResend } from "@/lib/mail/resend"
import { assertConversationId, getConversationDetail } from "@/lib/support/conversations"
import { SupportError } from "@/lib/support/errors"
import { json, withSupportAdmin } from "@/lib/support/http"
import { sendSupportReply } from "@/lib/support/replies"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Context = { params: Promise<{ id: string }> }

export async function POST(req: NextRequest, { params }: Context) {
  const { id } = await params
  return withSupportAdmin(
    req,
    async ({ admin, store, config }) => {
      assertConversationId(id)
      const body = (await req.json().catch(() => {
        throw new SupportError(400, "invalid_json")
      })) as { body?: unknown; clientRequestId?: unknown }

      const result = await sendSupportReply(
        { conversationId: id, admin, body: body?.body, clientRequestId: body?.clientRequestId },
        { store, config, send: sendViaResend },
      )
      return json({ duplicate: result.duplicate, ...(await getConversationDetail(id, store)) })
    },
    { mutation: true },
  )
}
