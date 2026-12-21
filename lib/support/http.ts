import { NextResponse, type NextRequest } from "next/server"
import { assertSameOrigin, requireSupportAdmin, type SupportAdmin } from "@/lib/support/auth"
import { getSupportConfig, type SupportConfig } from "@/lib/support/config"
import { SupportError, SupportNotReadyError } from "@/lib/support/errors"
import { getSupportStore, type SupportStore } from "@/lib/support/store"

export const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" }

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS })
}

export function errorResponse(error: unknown, missing?: string[]) {
  if (error instanceof SupportError) {
    const body: Record<string, unknown> = { error: error.code }
    if (error instanceof SupportNotReadyError && missing) body.missing = missing
    return json(body, error.status)
  }
  console.error("[support] Unexpected error:", error instanceof Error ? error.name : "unknown")
  return json({ error: "internal_error" }, 500)
}

export interface SupportContext {
  admin: SupportAdmin
  store: SupportStore
  config: SupportConfig
}

/**
 * Wraps an admin support route: authenticates first (so nothing about configuration leaks to
 * anonymous callers), then requires the inbox to be fully configured.
 */
export async function withSupportAdmin(
  req: NextRequest,
  handler: (context: SupportContext) => Promise<Response>,
  options: { mutation?: boolean } = {},
) {
  const config = getSupportConfig()
  try {
    if (options.mutation) assertSameOrigin(req)
    const store = getSupportStore()
    const admin = await requireSupportAdmin(req, store)
    if (!config.enabled) throw new SupportNotReadyError("Support inbox environment is incomplete")
    return await handler({ admin, store, config })
  } catch (error) {
    return errorResponse(error, config.missing)
  }
}
