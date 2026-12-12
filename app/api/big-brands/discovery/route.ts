import { NextResponse } from "next/server"
import { listDiscoveryMerchants } from "@/lib/national/merchants"

export const dynamic = "force-dynamic"

// Same short shared cache as /api/big-brands, so paused or expired offers drop off within ~30s.
const CACHE_HEADERS = { "Cache-Control": "public, max-age=0, s-maxage=30, must-revalidate" }
const NO_STORE_HEADERS = { "Cache-Control": "no-store" }

export async function GET() {
  try {
    const merchants = await listDiscoveryMerchants()
    return NextResponse.json({ merchants }, { headers: CACHE_HEADERS })
  } catch (error) {
    console.error("[big-brands/discovery] Catalogue lookup failed:", error instanceof Error ? error.message : error)
    return NextResponse.json(
      { error: "Big chain offers are unavailable right now." },
      { status: 503, headers: NO_STORE_HEADERS },
    )
  }
}
