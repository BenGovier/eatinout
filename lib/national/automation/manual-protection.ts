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
