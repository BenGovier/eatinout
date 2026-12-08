export type SenderVerification = "verified" | "failed" | "unknown"

export interface AuthenticationResults {
  spf: string | null
  dkim: string | null
  dmarc: string | null
}

const KNOWN_RESULTS = new Set(["pass", "fail", "gray", "processing_failed", "unknown"])

/** Keeps only the result values Resend documents, so unexpected input is stored as "not checked". */
export function normalizeAuthResult(value: unknown): string | null {
  if (typeof value !== "string") return null
  const result = value.trim().toLowerCase()
  return KNOWN_RESULTS.has(result) ? result : null
}

/**
 * Resend computes these results on its receiving server, so a sender cannot forge them.
 * Only an explicit failure counts as evidence of spoofing. "gray" means the message was unsigned,
 * unaligned, or the domain has no enforcing DMARC policy, which is normal for forwarded mail, and
 * missing results say nothing either way. Neither is treated as a failure.
 */
export function classifySender(auth: AuthenticationResults | null | undefined): SenderVerification {
  if (!auth) return "unknown"
  if (auth.dkim === "pass" || auth.dmarc === "pass") return "verified"
  if (auth.dmarc === "fail") return "failed"
  if (auth.spf === "fail" && auth.dkim === "fail") return "failed"
  return "unknown"
}

export function describeAuthResult(value: string | null): string {
  switch (value) {
    case "pass":
      return "pass"
    case "fail":
      return "fail"
    case "gray":
      return "inconclusive"
    case "processing_failed":
      return "check error"
    case "unknown":
      return "unknown"
    default:
      return "not checked"
  }
}
