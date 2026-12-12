import { NextResponse } from "next/server"
import { VISITOR_COOKIE } from "@/lib/national/merchant-events"

export const dynamic = "force-dynamic"

// The visitor cookie is HttpOnly, so withdrawing analytics consent clears it here.
export async function DELETE() {
  const response = new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } })
  response.cookies.set({ name: VISITOR_COOKIE, value: "", path: "/", maxAge: 0 })
  return response
}
