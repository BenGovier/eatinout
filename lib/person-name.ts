export const MAX_NAME_LENGTH = 255

export const SURNAME_REQUIRED_ERROR = "Please enter your surname."
export const SURNAME_INVALID_ERROR =
  "Surname can only contain letters, spaces, hyphens, apostrophes and full stops."

// Letters (including accented and non-Latin), combining marks, spaces, hyphens,
// straight/curly apostrophes and full stops. Must contain at least one letter.
const SURNAME_PATTERN = /^[\p{L}\p{M}' \u2019.-]+$/u
const HAS_LETTER = /\p{L}/u

export type SurnameResult =
  | { ok: true; value: string }
  | { ok: false; reason: "missing" | "invalid"; message: string }

export function validateSurname(input: unknown): SurnameResult {
  const value = typeof input === "string" ? input.trim() : ""
  if (!value) return { ok: false, reason: "missing", message: SURNAME_REQUIRED_ERROR }
  if (value.length > MAX_NAME_LENGTH || !SURNAME_PATTERN.test(value) || !HAS_LETTER.test(value)) {
    return { ok: false, reason: "invalid", message: SURNAME_INVALID_ERROR }
  }
  return { ok: true, value }
}
