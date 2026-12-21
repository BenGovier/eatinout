/** Client-safe definitions for linking a support conversation to a customer account. */

/**
 * Every manual link requires a completed identity check. Keep these keys identical to
 * support_conversations_customer_link_method_check in the customer-linking migration.
 */
export const LINK_METHODS = {
  phone_verified: {
    label: "Verified by phone",
    description: "You spoke to the customer and confirmed identity on a call.",
  },
  account_details_verified: {
    label: "Verified account details",
    description: "The customer confirmed details only the account holder should know.",
  },
  other_verified: {
    label: "Verified another way",
    description: "Identity was confirmed by another documented check. Describe it below.",
  },
} as const

export type LinkMethod = keyof typeof LINK_METHODS

export const LINK_NOTE_MIN = 20
export const LINK_NOTE_MAX = 500
const LINK_NOTE_MIN_WORDS = 3

/** Same rule as the migration's CHECK: three words of at least two letters, separated by non-letters. */
const NOTE_WORDS_PATTERN = /(\p{L}{2,}\P{L}+){2}\p{L}{2,}/u

export function isLinkMethod(value: unknown): value is LinkMethod {
  return typeof value === "string" && Object.hasOwn(LINK_METHODS, value)
}

/**
 * A verification explanation must describe the check, not just fill the field. The database enforces
 * length and word structure; the distinct-word check (not expressible in a CHECK) is enforced here.
 */
export function isMeaningfulNote(value: string) {
  const note = value.trim()
  if (note.length < LINK_NOTE_MIN || note.length > LINK_NOTE_MAX) return false
  if (!NOTE_WORDS_PATTERN.test(note)) return false
  const words = new Set(
    note
      .toLowerCase()
      .split(/\P{L}+/u)
      .filter((word) => word.length >= 2),
  )
  return words.size >= LINK_NOTE_MIN_WORDS
}

/** Only a manual link with a recorded verification method means a person's identity was confirmed. */
export function isIdentityVerified(source: string | null | undefined, method: string | null | undefined) {
  return source === "manual" && isLinkMethod(method)
}
