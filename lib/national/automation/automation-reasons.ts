/** Why a verified candidate was not published automatically. Safe to import in client components. */
export const AUTOMATION_REASON_TEXT: Record<string, string> = {
  auto_publication_disabled: "Automatic publication is turned off in Settings.",
  offer_paused_requires_review: "This offer is paused, so a person needs to decide whether it should go live again.",
  possible_manual_duplicate: "This looks like an offer that was added manually, so it needs a person to decide.",
  brand_not_active: "The brand is not active.",
  brand_logo_missing: "The brand has no saved logo.",
  deal_label_missing: "No deal label could be confirmed from the page.",
  description_missing: "No description was found on the page.",
  terms_missing: "No terms and conditions were found on the page or its linked terms page.",
  image_missing: "No image could be prepared.",
  image_failed: "The offer artwork could not be generated or stored.",
  start_date_missing: "No start date could be set.",
  expiry_before_start: "The expiry date is before the start date.",
  expired: "The offer's expiry date has already passed.",
  expiry_not_established: "No expiry date could be verified from the offer page or its terms.",
  expiry_changed: "The expiry date differs from the one verified before, so a person needs to confirm it.",
  expiry_reconfirmation_required: "An expiry date was verified before but could not be found this time.",
  open_ended_requires_monitoring: "The terms say this offer has no fixed end date. Open-ended offers need a person to approve them for now.",
  undated_requires_approval: "This new offer has no expiry date, so an administrator must approve it before it is first published.",
  terms_page_unavailable: "This offer's terms page could not be read.",
  terms_page_unmatched: "Terms pages were linked, but none could be matched to this offer.",
  terms_truncated: "The terms were too long to read in full, and no expiry date was found in the part that was read.",
  redemption_method_missing: "How to redeem the offer could not be confirmed from the page.",
  destination_url_missing: "The offer needs a link, but no redemption link was found.",
  voucher_code_missing: "The page says a code is needed, but no code was found.",
  title_too_long: "The offer title is longer than 160 characters.",
  description_too_long: "The description is longer than 2,000 characters.",
  terms_too_long: "The terms are longer than 5,000 characters.",
}

/**
 * automation_reasons holds reason codes (strings) plus, when artwork was prepared for a held-back candidate,
 * one `{ artwork_url }` entry. Readers that only want reason codes keep filtering for strings.
 */
export function storedArtworkUrl(reasons: unknown): string | null {
  if (!Array.isArray(reasons)) return null
  for (const entry of reasons) {
    if (entry && typeof entry === "object" && typeof (entry as { artwork_url?: unknown }).artwork_url === "string") {
      const url = (entry as { artwork_url: string }).artwork_url
      if (/^https:\/\//.test(url)) return url
    }
  }
  return null
}

export function describeAutomationReason(code: string): string {
  return AUTOMATION_REASON_TEXT[code] ?? `Not published automatically (${code}).`
}
