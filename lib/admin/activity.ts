import { AsyncLocalStorage } from "node:async_hooks"
import { db, isMissingTableError } from "./db"
import type { StaffIdentity } from "./session"

export type AdminRequestContext = { identity: StaffIdentity; ipHash: string | null }

/** Set by withAdminRoute so inline verifyAdminToken calls inside a handler reuse the checked identity. */
export const adminRequestContext = new AsyncLocalStorage<AdminRequestContext>()

export type ActivityEntry = {
  actorUserId: string | null
  actorEmail: string | null
  module: string
  action: string
  method?: string | null
  path?: string | null
  targetId?: string | null
  statusCode?: number | null
  details?: Record<string, unknown>
  sessionId?: string | null
  ipHash?: string | null
}

/** Best effort: a logging failure never changes the outcome of the action being logged. */
export async function logAdminActivity(entry: ActivityEntry): Promise<void> {
  try {
    const { error } = await db()
      .from("admin_activity_log")
      .insert({
        actor_user_id: entry.actorUserId,
        actor_email: entry.actorEmail,
        module: entry.module.slice(0, 64),
        action: entry.action.slice(0, 160),
        method: entry.method ?? null,
        path: entry.path?.slice(0, 300) ?? null,
        target_id: entry.targetId?.slice(0, 120) ?? null,
        status_code: entry.statusCode ?? null,
        details: entry.details ?? {},
        session_id: entry.sessionId ?? null,
        ip_hash: entry.ipHash ?? null,
      })
    if (error && !isMissingTableError(error)) console.error("Staff activity log write failed:", error.message)
  } catch (error) {
    console.error("Staff activity log write failed:", error instanceof Error ? error.message : "unknown")
  }
}

export function activityFromIdentity(identity: StaffIdentity, ipHash: string | null) {
  return {
    actorUserId: identity.userId,
    actorEmail: identity.email,
    sessionId: identity.sessionId,
    ipHash,
  }
}
