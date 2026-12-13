import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { assertConversationId } from "@/lib/support/conversations"
import { sanitizeFilename } from "@/lib/support/email"
import { SupportError } from "@/lib/support/errors"
import { withSupportAdmin } from "@/lib/support/http"
import { getResendInboundClient } from "@/lib/support/resend-inbound"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MAX_DOWNLOAD_BYTES = 40 * 1024 * 1024

type Context = { params: Promise<{ id: string }> }

/**
 * Streams an attachment from Resend through this admin-only route. Files are always downloaded
 * (never rendered inline) as application/octet-stream, so attached HTML or SVG cannot run on our origin.
 */
async function GET_handler(req: NextRequest, { params }: Context) {
  const { id } = await params
  return withSupportAdmin(req, async ({ store }) => {
    assertConversationId(id)
    const attachment = await store.getAttachment(id)
    if (!attachment) throw new SupportError(404, "not_found")

    const { data, error } = await getResendInboundClient().emails.receiving.attachments.get({
      emailId: attachment.resend_email_id,
      id: attachment.resend_attachment_id,
    })
    if (error || !data?.download_url) throw new SupportError(502, "attachment_unavailable")

    const downloadUrl = new URL(data.download_url)
    if (downloadUrl.protocol !== "https:") throw new SupportError(502, "attachment_unavailable")

    const file = await fetch(downloadUrl, { signal: AbortSignal.timeout(20_000), redirect: "error" })
    const length = Number(file.headers.get("content-length") ?? 0)
    if (!file.ok || !file.body || length > MAX_DOWNLOAD_BYTES) throw new SupportError(502, "attachment_unavailable")

    return new Response(file.body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${sanitizeFilename(attachment.filename)}"`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, no-store",
      },
    })
  })
}

export const GET = withAdminRoute(GET_handler)
