/** Client-safe definitions for linking a support conversation to a customer account. */

export const LINK_METHODS = {
  phone_verified: {
    label: "Verified by phone",
    description: "You spoke to the customer and confirmed identity on a call.",
    identityVerified: true,
  },
  account_details_verified: {
    label: "Verified account details",
    description: "The customer confirmed details only the account holder should know.",
    identityVerified: true,
  },
  other_verified: {
    label: "Verified another way",
    description: "Identity was confirmed by another documented check. Describe it below.",
    identityVerified: true,
  },
  context_only: {
    label: "Context only (not verified)",
    description: "Linked for reference. Identity is NOT confirmed — do not disclose or change account details.",
    identityVerified: false,
  },
} as const

export type LinkMethod = keyof typeof LINK_METHODS

export const LINK_NOTE_MIN = 10
export const LINK_NOTE_MAX = 500

export function isLinkMethod(value: unknown): value is LinkMethod {
  return typeof value === "string" && Object.hasOwn(LINK_METHODS, value)
}

/** Only a manual link with a verified method means a person's identity was confirmed. */
export function isIdentityVerified(source: string | null | undefined, method: string | null | undefined) {
  return source === "manual" && isLinkMethod(method) && LINK_METHODS[method].identityVerified
}
