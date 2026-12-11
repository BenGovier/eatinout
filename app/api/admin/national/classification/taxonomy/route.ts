import type { NextRequest } from "next/server"
import { handleGetTaxonomy } from "@/lib/national/classification/handlers"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  return handleGetTaxonomy(req)
}
