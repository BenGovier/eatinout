/** The Microsoft 365 mailbox customers write to. Replies are sent from this address. */
export const SUPPORT_MAILBOX_ADDRESS = "info@eatinout.com"

const EMAIL_PATTERN = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/

export interface SupportConfig {
  enabled: boolean
  /** Names of environment variables that are missing or invalid. Never contains values. */
  missing: string[]
  inboundAddress: string
  webhookSecret: string
  /** Recipient addresses whose mail becomes a conversation (case-insensitive). */
  acceptedRecipients: string[]
  /** Addresses that belong to EatinOut. Mail from them is never ingested and never replied to. */
  ownAddresses: string[]
}

/**
 * The inbox stays switched off unless every requirement is present. Database tables are checked
 * separately, at query time, and reported as SupportNotReadyError.
 */
export function getSupportConfig(env: NodeJS.ProcessEnv = process.env): SupportConfig {
  const missing: string[] = []
  const inboundAddress = env.SUPPORT_INBOUND_ADDRESS?.trim().toLowerCase() ?? ""
  const webhookSecret = env.RESEND_WEBHOOK_SECRET?.trim() ?? ""
  const sendingKey = env.RESEND_API_KEY?.trim() ?? ""
  const inboundKey = env.RESEND_INBOUND_API_KEY?.trim() ?? ""

  if (env.SUPPORT_INBOX_ENABLED?.trim() !== "true") missing.push("SUPPORT_INBOX_ENABLED")
  // Replies are sent through the shared sending team; received mail lives in the separate EatinOut
  // team, so the receiving key must be its own key, never a copy of the sending one.
  if (!sendingKey.startsWith("re_")) missing.push("RESEND_API_KEY")
  if (!inboundKey.startsWith("re_") || inboundKey === sendingKey) missing.push("RESEND_INBOUND_API_KEY")
  if (!webhookSecret.startsWith("whsec_")) missing.push("RESEND_WEBHOOK_SECRET")
  if (!EMAIL_PATTERN.test(inboundAddress) || inboundAddress === SUPPORT_MAILBOX_ADDRESS) {
    missing.push("SUPPORT_INBOUND_ADDRESS")
  }
  if (!env.JWT_SECRET?.trim()) missing.push("JWT_SECRET")
  if (!env.NEXT_PUBLIC_SUPABASE_URL?.trim()) missing.push("NEXT_PUBLIC_SUPABASE_URL")
  if (!env.SUPABASE_SERVICE_ROLE_KEY?.trim()) missing.push("SUPABASE_SERVICE_ROLE_KEY")

  const ownAddresses = [SUPPORT_MAILBOX_ADDRESS]
  if (inboundAddress) ownAddresses.push(inboundAddress)

  return {
    enabled: missing.length === 0,
    missing,
    inboundAddress,
    webhookSecret,
    acceptedRecipients: [...ownAddresses],
    ownAddresses,
  }
}
