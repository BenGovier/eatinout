import { MailConfigurationError } from "@/lib/mail/transport"

export type MailProvider = "smtp" | "graph"

/**
 * Selects the mail provider. Unset means "smtp", so existing deployments keep their current behaviour
 * until MAIL_PROVIDER=graph is set explicitly. An unrecognised value fails closed rather than guessing.
 */
export function getMailProvider(): MailProvider {
  const value = process.env.MAIL_PROVIDER?.trim().toLowerCase()

  if (!value || value === "smtp") return "smtp"
  if (value === "graph") return "graph"

  console.error("[mail] Refusing to send email: MAIL_PROVIDER must be 'smtp' or 'graph'")
  throw new MailConfigurationError()
}
