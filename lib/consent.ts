// Cookie consent, shared by the browser and the server. The choice itself is stored in a strictly necessary
// first-party cookie (no identifier). Optional categories stay off until the visitor opts in.
//   analytics: Google Tag Manager, the eo_vid visitor cookie and share attribution (30-day window)
//   marketing: Meta Pixel

export const CONSENT_COOKIE = "eo_consent"
export const CONSENT_VERSION = 1
export const CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 180
export const CONSENT_CHANGE_EVENT = "eo:consent-change"
export const OPEN_PREFERENCES_EVENT = "eo:open-cookie-preferences"

export type ConsentChoice = { analytics: boolean; marketing: boolean }

const VALUE_PATTERN = /^v(\d+)\.a([01])\.m([01])$/

export function serializeConsent(choice: ConsentChoice): string {
  return `v${CONSENT_VERSION}.a${choice.analytics ? 1 : 0}.m${choice.marketing ? 1 : 0}`
}

/** Returns null when no valid, current choice has been made (the banner should then be shown). */
export function parseConsent(value: string | null | undefined): ConsentChoice | null {
  if (!value) return null
  const match = VALUE_PATTERN.exec(value.trim())
  if (!match || Number(match[1]) !== CONSENT_VERSION) return null
  return { analytics: match[2] === "1", marketing: match[3] === "1" }
}

export function hasAnalyticsConsent(value: string | null | undefined): boolean {
  return parseConsent(value)?.analytics === true
}

export function readBrowserConsent(): ConsentChoice | null {
  if (typeof document === "undefined") return null
  const entry = document.cookie.split("; ").find((part) => part.startsWith(`${CONSENT_COOKIE}=`))
  return parseConsent(entry ? decodeURIComponent(entry.slice(CONSENT_COOKIE.length + 1)) : null)
}

export function browserHasAnalyticsConsent(): boolean {
  return readBrowserConsent()?.analytics === true
}
