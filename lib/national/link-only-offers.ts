import { OFFER_ID_PATTERN } from "@/lib/national/public-offer-rules"

type MethodRow = { id: string; redemption_method: string | null }

type MethodQuery = {
  from: (table: string) => {
    select: (columns: string) => {
      in: (column: string, values: string[]) => PromiseLike<{ data: MethodRow[] | null; error: { message: string } | null }>
    }
  }
}

async function defaultClient(): Promise<MethodQuery> {
  // Imported lazily because the shared admin client throws while loading when credentials are missing.
  const { supabaseAdmin } = await import("@/lib/supabase/admin")
  return supabaseAdmin as unknown as MethodQuery
}

/**
 * Returns which of the given live offers redeem by link only, so the page can show the one-tap button.
 * Reads the method type alone; destinations and codes stay behind the authenticated claim API.
 * Any failure returns an empty list, which keeps every offer on the existing "Get offer" path.
 */
export async function listLinkOnlyOfferIds(offerIds: string[], getClient: () => Promise<MethodQuery> = defaultClient) {
  const ids = offerIds.filter((id) => OFFER_ID_PATTERN.test(id))
  if (ids.length === 0) return []
  try {
    const client = await getClient()
    const { data, error } = await client.from("national_offers").select("id, redemption_method").in("id", ids)
    if (error) {
      console.error("[big-brands/merchant] Redemption method lookup failed:", error.message)
      return []
    }
    return (data ?? []).filter((row) => row.redemption_method === "link").map((row) => row.id)
  } catch (error) {
    console.error("[big-brands/merchant] Redemption method lookup failed:", error instanceof Error ? error.message : "unknown error")
    return []
  }
}
