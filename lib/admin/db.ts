import { createHash } from "node:crypto"
import supabaseAdmin from "@/lib/supabase/admin"

export type StaffUserRow = {
  id: string
  email: string | null
  role: string | null
  is_deleted: boolean | null
  first_name: string | null
  last_name: string | null
}

export type StaffRow = {
  user_id: string
  role_key: string
  permissions: unknown
  status: "active" | "suspended"
  is_shared_account: boolean
  invited_by: string | null
  approved_at: string
  suspended_at: string | null
  last_login_at: string | null
  created_at: string
}

export type StaffSessionRow = {
  id: string
  user_id: string
  created_at: string
  expires_at: string
  last_seen_at: string
  revoked_at: string | null
  revoked_reason: string | null
  user_agent: string | null
}

export const USER_COLUMNS = "id, email, role, is_deleted, first_name, last_name"
export const STAFF_COLUMNS =
  "user_id, role_key, permissions, status, is_shared_account, invited_by, approved_at, suspended_at, last_login_at, created_at"
export const SESSION_COLUMNS = "id, user_id, created_at, expires_at, last_seen_at, revoked_at, revoked_reason, user_agent"

export class StaffSchemaError extends Error {}

export function db() {
  return supabaseAdmin
}

type PostgrestErrorLike = { code?: string; message?: string } | null | undefined

export function isMissingTableError(error: PostgrestErrorLike) {
  if (!error) return false
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /could not find the table|relation .* does not exist/i.test(error.message ?? "")
  )
}

let schemaCache: { ready: boolean; checkedAt: number } | null = null
const NOT_READY_RECHECK_MS = 30_000

/**
 * True once the admin staff migration has been applied. Before that the app keeps the previous
 * single-admin behaviour so deploying this code can never lock the team out. Any other database error
 * is thrown so callers fail closed.
 */
export async function isStaffSchemaReady(): Promise<boolean> {
  if (schemaCache?.ready) return true
  if (schemaCache && Date.now() - schemaCache.checkedAt < NOT_READY_RECHECK_MS) return false

  const { error } = await db().from("admin_staff").select("user_id", { head: true, count: "exact" }).limit(1)
  if (error && !isMissingTableError(error)) throw new StaffSchemaError(error.message)
  schemaCache = { ready: !error, checkedAt: Date.now() }
  return schemaCache.ready
}

export function resetStaffSchemaCache() {
  schemaCache = null
}

export async function getStaffUser(id: string): Promise<StaffUserRow | null> {
  const { data, error } = await db().from("users").select(USER_COLUMNS).eq("id", id).maybeSingle()
  if (error) throw new StaffSchemaError(error.message)
  return (data as StaffUserRow | null) ?? null
}

export async function getStaffRow(userId: string): Promise<StaffRow | null> {
  const { data, error } = await db().from("admin_staff").select(STAFF_COLUMNS).eq("user_id", userId).maybeSingle()
  if (error) throw new StaffSchemaError(error.message)
  return (data as StaffRow | null) ?? null
}

export async function getStaffSession(id: string): Promise<StaffSessionRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data, error } = await db().from("admin_sessions").select(SESSION_COLUMNS).eq("id", id).maybeSingle()
  if (error) throw new StaffSchemaError(error.message)
  return (data as StaffSessionRow | null) ?? null
}

export async function revokeAllStaffSessions(userId: string, reason: string, revokedBy: string | null) {
  const { error } = await db()
    .from("admin_sessions")
    .update({ revoked_at: new Date().toISOString(), revoked_reason: reason, revoked_by: revokedBy })
    .eq("user_id", userId)
    .is("revoked_at", null)
  if (error) throw new StaffSchemaError(error.message)
}

export async function revokeStaffSession(id: string, reason: string, revokedBy: string | null) {
  const { error } = await db()
    .from("admin_sessions")
    .update({ revoked_at: new Date().toISOString(), revoked_reason: reason, revoked_by: revokedBy })
    .eq("id", id)
    .is("revoked_at", null)
  if (error) throw new StaffSchemaError(error.message)
}

/** One-way hash so logs can correlate requests without storing raw IP addresses. */
export function hashIp(ip: string | null | undefined): string | null {
  const salt = process.env.EMAIL_OTP_HMAC_SECRET ?? process.env.JWT_SECRET
  if (!ip || !salt) return null
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32)
}

export function clientIp(headers: Headers): string | null {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || null
}

export function displayName(user: Pick<StaffUserRow, "first_name" | "last_name" | "email">) {
  return [user.first_name, user.last_name].filter(Boolean).join(" ").trim() || user.email || "Staff member"
}
