import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  DB,
  getLondonWeekBounds,
  getVoucherSettings,
  hasWeeklyV2CutoverBegun,
  isWeeklyLimitedOffer,
} from "@/lib/weekly-vouchers";
import type { WeeklyAvailability } from "@/lib/weekly-availability-shared";

export type { WeeklyAvailability } from "@/lib/weekly-availability-shared";

export interface WeeklyAvailabilityOfferInput {
  id: string;
  recurring_type?: string | null;
  max_redemption_limit?: number | null;
  is_unlimited?: boolean | null;
  expiry_date?: string | null;
  run_until_further?: boolean | null;
  status?: string | null;
  is_deactivated?: boolean | null;
}

interface AvailabilityRow {
  offer_id: string;
  max_redemption_limit: number | null;
  claimed_this_week: number | null;
  remaining_this_week: number | null;
}

const ID_CHUNK_SIZE = 100;

async function fetchAvailabilityRows(ids: string[]): Promise<Map<string, AvailabilityRow> | null> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK_SIZE) chunks.push(ids.slice(i, i + ID_CHUNK_SIZE));

  const results = await Promise.all(
    chunks.map((chunk) =>
      supabaseAdmin
        .from(DB.availabilityView)
        .select("offer_id, max_redemption_limit, claimed_this_week, remaining_this_week")
        .in("offer_id", chunk)
    )
  );

  const rows = new Map<string, AvailabilityRow>();
  for (const res of results) {
    if (res.error) {
      console.error("Error reading weekly_offer_availability:", res.error);
      return null;
    }
    for (const row of (res.data ?? []) as AvailabilityRow[]) rows.set(String(row.offer_id), row);
  }
  return rows;
}

function replenishesNextWeek(offer: WeeklyAvailabilityOfferInput, periodEnd: string): boolean {
  if (offer.is_deactivated || (offer.status && offer.status !== "active")) return false;
  if (offer.run_until_further || !offer.expiry_date) return true;
  return new Date(offer.expiry_date).getTime() > new Date(periodEnd).getTime();
}

/**
 * Authoritative weekly availability for many offers in one batch: one settings
 * read, one week-bounds call and one view query per 100 offers, regardless of
 * how many cards render them. Read-only. Offers that are not weekly limited are
 * omitted from the result. If anything cannot be verified, the offer is marked
 * "unknown" so callers show nothing rather than legacy counts.
 */
export async function getWeeklyAvailabilityMap(
  offers: WeeklyAvailabilityOfferInput[]
): Promise<Map<string, WeeklyAvailability>> {
  const weekly = new Map<string, WeeklyAvailabilityOfferInput>();
  for (const offer of offers) {
    if (offer?.id && isWeeklyLimitedOffer(offer)) weekly.set(String(offer.id), offer);
  }

  const result = new Map<string, WeeklyAvailability>();
  if (weekly.size === 0) return result;

  const markAll = (value: WeeklyAvailability) => {
    for (const id of weekly.keys()) result.set(id, value);
    return result;
  };

  try {
    const [settings, bounds, rows] = await Promise.all([
      getVoucherSettings(),
      getLondonWeekBounds(),
      fetchAvailabilityRows([...weekly.keys()]),
    ]);

    if (!settings || !hasWeeklyV2CutoverBegun(settings)) return markAll({ state: "unknown" });
    if (!settings.weeklyClaimsEnabled) return markAll({ state: "paused" });
    if (!bounds || !rows) return markAll({ state: "unknown" });

    for (const [id, offer] of weekly) {
      const row = rows.get(id);
      const total = Number(row?.max_redemption_limit ?? offer.max_redemption_limit);
      const claimed = Number(row?.claimed_this_week ?? 0);
      const rawRemaining =
        row?.remaining_this_week !== null && row?.remaining_this_week !== undefined
          ? Number(row.remaining_this_week)
          : total - claimed;

      if (!row || !Number.isFinite(total) || total <= 0 || !Number.isFinite(rawRemaining)) {
        result.set(id, { state: "unknown" });
        continue;
      }

      const remaining = Math.min(total, Math.max(0, Math.floor(rawRemaining)));
      result.set(
        id,
        remaining > 0
          ? { state: "available", remaining, total }
          : { state: "sold_out", replenishesMonday: replenishesNextWeek(offer, bounds.periodEnd) }
      );
    }
    return result;
  } catch (error) {
    console.error("Error building weekly availability:", error);
    return markAll({ state: "unknown" });
  }
}
