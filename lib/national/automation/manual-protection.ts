import type { SupabaseClient } from "@supabase/supabase-js"

export class ManualOfferProtectedError extends Error {
  constructor(offerId: string) {
    super(`Offer ${offerId} was created manually and cannot be modified by automation`)
    this.name = "ManualOfferProtectedError"
  }
}

/** Offers without an explicit automation origin (including rows from before the migration) are manual. */
export function canAutomationModifyOffer(offer: { origin?: string | null }): boolean {
  return offer.origin === "automation"
}

export function assertAutomationMayModifyOffer(offer: { id: string; origin?: string | null }): void {
  if (!canAutomationModifyOffer(offer)) throw new ManualOfferProtectedError(offer.id)
}

/** Identity and ownership columns automation may never rewrite on an existing offer. */
const AUTOMATION_IMMUTABLE_FIELDS = ["id", "origin", "brand_id", "source_id", "offer_key", "created_at", "created_by"]

/**
 * The only path for automation to update an offer. The update is filtered on origin = 'automation' in the
 * same statement, so a manual offer is never edited, paused or unpublished even if a stale read said
 * otherwise. Throws ManualOfferProtectedError when no automation offer matched. Administrator edits do not
 * use this helper and are unaffected.
 */
export async function updateAutomationOffer(
  db: SupabaseClient,
  offerId: string,
  changes: Record<string, unknown>,
): Promise<void> {
  const blocked = Object.keys(changes).filter((key) => AUTOMATION_IMMUTABLE_FIELDS.includes(key))
  if (blocked.length) throw new Error(`Automation cannot change ${blocked.join(", ")}`)
  if (!Object.keys(changes).length) throw new Error("Nothing to update")

  const { data, error } = await db
    .from("national_offers")
    .update(changes)
    .eq("id", offerId)
    .eq("origin", "automation")
    .select("id")
  if (error) throw new Error(`Automation offer update failed: ${error.message}`)
  if (!data || data.length === 0) throw new ManualOfferProtectedError(offerId)
}
