import { createHash } from "node:crypto"

/** Upper bound on page text kept in memory after scraping; anything longer is cut. */
export const MAX_CONTENT_CHARS = 200_000
/** Pages with less readable text than this are treated as incomplete, never as "offers removed". */
export const MIN_CONTENT_CHARS = 200

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex")
}

/**
 * Readable page text used both for extraction and for evidence checks: markdown images and link targets
 * removed, HTML tags stripped, unicode normalised and whitespace collapsed per line.
 */
export function normaliseContent(markdown: string): string {
  return markdown
    .slice(0, MAX_CONTENT_CHARS * 2)
    .normalize("NFKC")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]{0,500}>/g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line, index, lines) => line !== "" || (index > 0 && lines[index - 1] !== ""))
    .join("\n")
    .trim()
    .slice(0, MAX_CONTENT_CHARS)
}

/** Form used for substring evidence checks: lowercase, straight quotes, no markdown emphasis, single spaces. */
export function normaliseForMatch(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u2033]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[*_#>`|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** Fingerprint of a page. Formatting-only differences produce the same hash. */
export function contentFingerprint(normalisedContent: string): string {
  return sha256Hex(normaliseForMatch(normalisedContent))
}
