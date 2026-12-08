import { NextResponse, type NextRequest } from "next/server"
import { getSupportConfig } from "@/lib/support/config"
import { handleResendWebhook, MAX_WEBHOOK_BODY_BYTES } from "@/lib/support/inbound"
import { getResendInboundClient } from "@/lib/support/resend-inbound"
import { getSupportStore } from "@/lib/support/store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(req: NextRequest) {
  const config = getSupportConfig()
  // Inactive until fully configured; reveals nothing about which setting is missing.
  if (!config.enabled) return NextResponse.json({ error: "support_inbox_not_configured" }, { status: 503 })

  if (Number(req.headers.get("content-length") ?? 0) > MAX_WEBHOOK_BODY_BYTES) {
    return NextResponse.json({ error: "payload_too_large" }, { status: 413 })
  }
  // Signature verification needs the exact raw bytes, so the body is read as text, never parsed first.
  const rawBody = await req.text()
  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
    return NextResponse.json({ error: "payload_too_large" }, { status: 413 })
  }

  const result = await handleResendWebhook(
    { rawBody, headers: req.headers },
    { store: getSupportStore(), config, resend: getResendInboundClient() },
  )
  return NextResponse.json(result.body, { status: result.status })
}
