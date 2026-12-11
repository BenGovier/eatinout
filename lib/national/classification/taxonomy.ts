/** Controlled taxonomy. Must match the seed list in 20261216120000_national_offer_classification.sql (tested). */
export const TAXONOMY_GROUPS = ["food", "deal", "occasion", "price"] as const
export type TaxonomyGroup = (typeof TAXONOMY_GROUPS)[number]
/** Groups the AI may choose. Price bands come only from prices stated in the offer, never from the AI. */
export const AI_GROUPS = ["food", "deal", "occasion"] as const satisfies readonly TaxonomyGroup[]
export type AiGroup = (typeof AI_GROUPS)[number]

export const GROUP_LABELS: Record<TaxonomyGroup, string> = {
  food: "Food type",
  deal: "Deal type",
  occasion: "Occasion",
  price: "Price",
}

export type TaxonomyEntry = { key: string; name: string; group: TaxonomyGroup }

export const TAXONOMY: TaxonomyEntry[] = [
  { group: "food", key: "burgers", name: "Burgers" },
  { group: "food", key: "pizza", name: "Pizza" },
  { group: "food", key: "chicken", name: "Chicken" },
  { group: "food", key: "italian", name: "Italian" },
  { group: "food", key: "asian", name: "Asian" },
  { group: "food", key: "mexican", name: "Mexican" },
  { group: "food", key: "indian", name: "Indian" },
  { group: "food", key: "pub-food", name: "Pub food" },
  { group: "food", key: "steak-grill", name: "Steak & grill" },
  { group: "food", key: "coffee-bakery", name: "Coffee & bakery" },
  { group: "food", key: "desserts", name: "Desserts & sweet treats" },
  { group: "food", key: "vegetarian-vegan", name: "Vegetarian & vegan" },
  { group: "deal", key: "percentage-off", name: "Percentage off" },
  { group: "deal", key: "money-off", name: "Money off" },
  { group: "deal", key: "fixed-price", name: "Fixed price" },
  { group: "deal", key: "multi-buy", name: "Multi-buy" },
  { group: "deal", key: "free-item", name: "Free item" },
  { group: "deal", key: "kids-eat-free", name: "Kids eat free" },
  { group: "deal", key: "set-menu", name: "Set menu" },
  { group: "deal", key: "drinks-deal", name: "Drinks deal" },
  { group: "occasion", key: "breakfast", name: "Breakfast" },
  { group: "occasion", key: "lunch", name: "Lunch" },
  { group: "occasion", key: "dinner", name: "Dinner" },
  { group: "occasion", key: "family", name: "Family" },
  { group: "occasion", key: "date-night", name: "Date night" },
  { group: "occasion", key: "takeaway-delivery", name: "Takeaway & delivery" },
  { group: "occasion", key: "weekday", name: "Weekday" },
  { group: "occasion", key: "student", name: "Student" },
  { group: "price", key: "price-10-or-less", name: "£10 or less" },
  { group: "price", key: "price-20-or-less", name: "£20 or less" },
]

export const CLASSIFIER_VERSION = "2026-12-16.2"
/** One try plus three automatic retries; the database flags the offer after the fourth failure. */
export const MAX_ATTEMPTS = 4
export const MAX_PER_GROUP: Record<TaxonomyGroup, number> = { food: 4, deal: 3, occasion: 5, price: 2 }

export function keysForGroup(group: TaxonomyGroup): string[] {
  return TAXONOMY.filter((entry) => entry.group === group).map((entry) => entry.key)
}
