import { NextResponse } from "next/server"
import { TeamError } from "./team"

export async function teamResponse(run: () => Promise<unknown>): Promise<Response> {
  try {
    const data = await run()
    return NextResponse.json({ success: true, ...(data && typeof data === "object" ? data : {}) })
  } catch (error) {
    if (error instanceof TeamError) {
      return NextResponse.json({ success: false, code: error.code, message: error.message }, { status: error.status })
    }
    console.error("Team request failed:", error instanceof Error ? error.message : "unknown")
    return NextResponse.json({ success: false, message: "Something went wrong" }, { status: 500 })
  }
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json()
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  } catch {
    throw new TeamError(400, "invalid_body", "Invalid request body")
  }
}

export function requestOrigin(req: Request) {
  return new URL(req.url).origin
}
