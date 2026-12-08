import { Resend } from "resend"
import { SupportNotReadyError } from "@/lib/support/errors"

let cachedClient: { apiKey: string; client: Resend } | null = null

/**
 * Client for the separate EatinOut Resend team that receives support mail. It only reads received
 * emails and their attachments; every outgoing email, support replies included, still goes through
 * the shared sending team's RESEND_API_KEY in lib/mail/resend.
 */
export function getResendInboundClient(env: NodeJS.ProcessEnv = process.env): Resend {
  const apiKey = env.RESEND_INBOUND_API_KEY?.trim()
  if (!apiKey?.startsWith("re_")) throw new SupportNotReadyError("RESEND_INBOUND_API_KEY is missing or invalid")

  if (cachedClient?.apiKey !== apiKey) cachedClient = { apiKey, client: new Resend(apiKey) }
  return cachedClient.client
}
