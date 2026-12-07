import nodemailer from "nodemailer"

export const MAIL_FROM_ADDRESS = "Info@eatinout.com"
export const SUPPORT_INBOX_ADDRESS = "info@eatinout.com"

const DEFAULT_SMTP_HOST = "smtp.office365.com"
const DEFAULT_SMTP_PORT = 587
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"])

export class MailConfigurationError extends Error {
  constructor() {
    super("Email sending is not configured")
    this.name = "MailConfigurationError"
  }
}

interface SmtpConfig {
  host: string
  port: number
  user: string
  password: string
}

export function getSmtpConfig(): SmtpConfig {
  const user = process.env.SMTP_USER?.trim()
  const password = process.env.SMTP_PASSWORD

  if (!user || !password) {
    const missing = [!user && "SMTP_USER", !password && "SMTP_PASSWORD"].filter(Boolean).join(", ")
    console.error(`[mail] Refusing to send email: missing environment variable(s) ${missing}`)
    throw new MailConfigurationError()
  }

  const host = process.env.SMTP_HOST?.trim() || DEFAULT_SMTP_HOST
  const port = Number.parseInt(process.env.SMTP_PORT ?? "", 10) || DEFAULT_SMTP_PORT

  return { host, port, user, password }
}

export function createMailTransport() {
  const { host, port, user, password } = getSmtpConfig()
  const secure = port === 465

  return nodemailer.createTransport({
    host,
    port,
    secure,
    // Refuse to send credentials over an unencrypted connection, except to a
    // loopback host (local mock SMTP servers used in tests).
    requireTLS: !secure && !LOOPBACK_HOSTS.has(host),
    auth: { user, pass: password },
  })
}

/** Error details that are safe to log: never includes credentials or message content. */
export function describeMailError(error: unknown) {
  if (!(error instanceof Error)) return { name: "UnknownError" }

  if (error.name === "GraphMailError") {
    const { stage, status, code, aadsts, requestId } = error as Error & {
      stage?: string
      status?: number
      code?: string
      aadsts?: number
      requestId?: string
    }
    return { name: error.name, stage, status, code, aadsts, requestId }
  }

  if (error.name === "ResendMailError") {
    const { stage, status, code, attempts } = error as Error & {
      stage?: string
      status?: number
      code?: string
      attempts?: number
    }
    return { name: error.name, stage, status, code, attempts }
  }

  const { code, responseCode } = error as Error & { code?: string; responseCode?: number }
  return { name: error.name, code, responseCode }
}
