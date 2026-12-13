import { withAdminRoute } from "@/lib/admin/with-admin-route"
import type { NextRequest } from "next/server"
import { requireSupportAdmin } from "@/lib/support/auth"
import { getSupportConfig } from "@/lib/support/config"
import { SupportNotReadyError } from "@/lib/support/errors"
import { errorResponse, json } from "@/lib/support/http"
import { getSupportStore } from "@/lib/support/store"

export const dynamic = "force-dynamic"

/** Tells the admin UI whether the inbox is set up, and if so how many conversations are unread. */
async function GET_handler(req: NextRequest) {
  const config = getSupportConfig()
  try {
    const store = getSupportStore()
    const admin = await requireSupportAdmin(req, store)
    if (!config.enabled) return json({ configured: false, missing: config.missing })
    try {
      const unreadConversations = await store.countUnreadConversations()
      return json({ configured: true, unreadConversations, inboundAddress: config.inboundAddress, adminId: admin.id })
    } catch (error) {
      if (error instanceof SupportNotReadyError) return json({ configured: false, missing: ["DATABASE_MIGRATION"] })
      throw error
    }
  } catch (error) {
    return errorResponse(error)
  }
}

export const GET = withAdminRoute(GET_handler)
