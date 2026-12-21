/** An expected failure with a safe, user-facing code. Never carries message content or addresses. */
export class SupportError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message?: string) {
    super(message ?? code)
    this.name = "SupportError"
    this.status = status
    this.code = code
  }
}

/** The inbox's tables or environment variables are not configured yet. */
export class SupportNotReadyError extends SupportError {
  constructor(reason: string) {
    super(503, "support_inbox_not_configured", reason)
    this.name = "SupportNotReadyError"
  }
}
