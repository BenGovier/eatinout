import {
  DEFAULT_RESTAURANT_DISTANCE_FILTER_MILES,
  isRestaurantDistanceFilterMiles,
} from "@/lib/constants";

/**
 * Radius (miles) for `/api/restaurants/all`, or `null` when no distance filter applies.
 *
 * A radius applies only when the caller explicitly sends `maxDistanceMiles` (the map's
 * distance control). Browse listings, search, carousels and the welcome page omit it and
 * must include every eligible restaurant regardless of location or missing coordinates.
 */
export function resolveRestaurantRadiusMiles(raw: string | null): number | null {
  const value = raw?.trim().toLowerCase();
  if (!value || value === "all") return null;
  const parsed = parseInt(value, 10);
  return isRestaurantDistanceFilterMiles(parsed)
    ? parsed
    : DEFAULT_RESTAURANT_DISTANCE_FILTER_MILES;
}
