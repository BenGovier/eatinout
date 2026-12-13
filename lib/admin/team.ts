import { createHash, randomBytes } from "node:crypto"
import sendEmail from "@/lib/sendEmail"
import { activityFromIdentity, adminRequestContext, logAdminActivity } from "./activity"
import { isEnforcementActiveSafe } from "./enforcement"
import { db, displayName, revokeAllStaffSessions, revokeStaffSession, USER_COLUMNS, STAFF_COLUMNS, type StaffRow, type StaffUserRow } from "./db"
import {
  diffFromPreset,
  isRoleKey,
  resolvePermissions,
  roleName,
  sanitizeOverrides,
  type EffectivePermissions,
  type PermissionOverrides,
  type RoleKey,
} from "./permissions"
import type { StaffIdentity } from "./session"

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const INVITE_RESEND_COOLDOWN_MS = 60 * 1000
export const MAX_INVITE_SENDS = 5
const EMAIL_PATTERN = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/

export class TeamError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

export function currentActor(): { identity: StaffIdentity; ipHash: string | null } {
  const store = adminRequestContext.getStore()
  if (!store) throw new TeamError(401, "no_session", "Sign in again")
  if (store.identity.mode !== "staff") {
    throw new TeamError(409, "schema_not_ready", "Staff accounts aren't enabled yet. Apply the staff migration first.")
  }
  return store
}

async function audit(action: string, targetId: string | null, details: Record<string, unknown>) {
  const { identity, ipHash } = currentActor()
  await logAdminActivity({
    ...activityFromIdentity(identity, ipHash),
    module: "team",
    action,
    targetId,
    statusCode: 200,
    details,
  })
}

function mapDbError(error: { message?: string; code?: string } | null, fallback: string): never {
  if (error?.message?.includes("last active Super Admin")) {
    throw new TeamError(409, "last_super_admin", "You can't remove or downgrade the last active Super Admin.")
  }
  console.error(`Team operation failed (${fallback}):`, error?.message)
  throw new TeamError(500, "db_error", fallback)
}

export function normaliseEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : ""
  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw new TeamError(400, "invalid_email", "Enter a valid email address")
  }
  return email
}

/** Validates a requested role plus optional explicit permissions; stores only the differences from the preset. */
export function parseAccess(body: { roleKey?: unknown; permissions?: unknown }): {
  roleKey: RoleKey
  overrides: PermissionOverrides
  effective: EffectivePermissions
} {
  if (!isRoleKey(body.roleKey)) throw new TeamError(400, "invalid_role", "Choose a valid role")
  const roleKey = body.roleKey
  if (roleKey === "super_admin") {
    return { roleKey, overrides: {}, effective: resolvePermissions(roleKey, {}) }
  }
  const requested = body.permissions === undefined ? {} : sanitizeOverrides(body.permissions)
  const effective = resolvePermissions(roleKey, requested)
  return { roleKey, overrides: diffFromPreset(roleKey, effective), effective }
}

export type StaffListItem = {
  userId: string
  email: string | null
  name: string
  roleKey: string
  roleName: string
  status: "active" | "suspended" | "awaiting_approval"
  isSharedAccount: boolean
  isYou: boolean
  lastLoginAt: string | null
  approvedAt: string | null
  activeSessions: number
  permissions: EffectivePermissions | null
  overrides: PermissionOverrides
}

export async function listStaff(): Promise<StaffListItem[]> {
  const { identity } = currentActor()
  const client = db()
  const [staffRes, adminsRes, sessionsRes] = await Promise.all([
    client.from("admin_staff").select(STAFF_COLUMNS),
    client.from("users").select(USER_COLUMNS).eq("role", "admin"),
    client
      .from("admin_sessions")
      .select("user_id")
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString()),
  ])
  if (staffRes.error) mapDbError(staffRes.error, "Couldn't load staff")
  if (adminsRes.error) mapDbError(adminsRes.error, "Couldn't load staff")
  if (sessionsRes.error) mapDbError(sessionsRes.error, "Couldn't load sessions")

  const staffRows = (staffRes.data ?? []) as StaffRow[]
  const users = new Map(((adminsRes.data ?? []) as StaffUserRow[]).map((user) => [String(user.id), user]))
  const missing = staffRows.map((row) => row.user_id).filter((id) => !users.has(id))
  if (missing.length) {
    const { data } = await client.from("users").select(USER_COLUMNS).in("id", missing)
    for (const user of (data ?? []) as StaffUserRow[]) users.set(String(user.id), user)
  }
  const sessionCounts = new Map<string, number>()
  for (const row of (sessionsRes.data ?? []) as { user_id: string }[]) {
    sessionCounts.set(row.user_id, (sessionCounts.get(row.user_id) ?? 0) + 1)
  }

  const staffIds = new Set(staffRows.map((row) => row.user_id))
  const items: StaffListItem[] = staffRows.map((row) => {
    const user = users.get(row.user_id)
    return {
      userId: row.user_id,
      email: user?.email ?? null,
      name: user ? displayName(user) : row.user_id,
      roleKey: row.role_key,
      roleName: roleName(row.role_key),
      status: row.status,
      isSharedAccount: row.is_shared_account,
      isYou: row.user_id === identity.userId,
      lastLoginAt: row.last_login_at,
      approvedAt: row.approved_at,
      activeSessions: sessionCounts.get(row.user_id) ?? 0,
      permissions: resolvePermissions(row.role_key, row.permissions),
      overrides: sanitizeOverrides(row.permissions),
    }
  })

  // Existing administrators are listed but get no access until a Super Admin explicitly approves them.
  for (const user of users.values()) {
    const id = String(user.id)
    if (staffIds.has(id) || user.is_deleted || user.role !== "admin") continue
    items.push({
      userId: id,
      email: user.email,
      name: displayName(user),
      roleKey: "none",
      roleName: "Not approved",
      status: "awaiting_approval",
      isSharedAccount: false,
      isYou: false,
      lastLoginAt: null,
      approvedAt: null,
      activeSessions: 0,
      permissions: null,
      overrides: {},
    })
  }

  const order = { active: 0, awaiting_approval: 1, suspended: 2 }
  return items.sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name))
}

async function requireUser(userId: string): Promise<StaffUserRow> {
  const { data, error } = await db().from("users").select(USER_COLUMNS).eq("id", userId).maybeSingle()
  if (error) mapDbError(error, "Couldn't load that account")
  if (!data) throw new TeamError(404, "not_found", "Staff member not found")
  return data as StaffUserRow
}

async function requireStaff(userId: string): Promise<StaffRow> {
  const { data, error } = await db().from("admin_staff").select(STAFF_COLUMNS).eq("user_id", userId).maybeSingle()
  if (error) mapDbError(error, "Couldn't load that staff member")
  if (!data) throw new TeamError(404, "not_found", "Staff member not found")
  return data as StaffRow
}

/** Explicit approval of an existing administrator account. Nothing is approved automatically. */
export async function approveExistingAdmin(userId: string, body: { roleKey?: unknown; permissions?: unknown }) {
  const { identity } = currentActor()
  const user = await requireUser(userId)
  if (user.role !== "admin" || user.is_deleted) {
    throw new TeamError(400, "not_admin", "Only existing administrator accounts can be approved here. Invite everyone else.")
  }
  const access = parseAccess(body)
  const { error } = await db().from("admin_staff").insert({
    user_id: userId,
    role_key: access.roleKey,
    permissions: access.overrides,
    status: "active",
    invited_by: identity.userId,
    approved_at: new Date().toISOString(),
  })
  if (error?.code === "23505") throw new TeamError(409, "already_staff", "This account is already approved")
  if (error) mapDbError(error, "Couldn't approve this account")
  await audit("team.staff.approve", userId, { email: user.email, role: access.roleKey, overrides: access.overrides })
}

export async function updateStaffAccess(userId: string, body: { roleKey?: unknown; permissions?: unknown }) {
  const { identity } = currentActor()
  const before = await requireStaff(userId)
  const access = parseAccess(body)
  if (userId === identity.userId && before.role_key === "super_admin" && access.roleKey !== "super_admin") {
    throw new TeamError(400, "self_downgrade", "You can't remove your own Super Admin role. Ask another Super Admin.")
  }
  const { error } = await db()
    .from("admin_staff")
    .update({ role_key: access.roleKey, permissions: access.overrides, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
  if (error) mapDbError(error, "Couldn't update access")
  await audit("team.staff.update_access", userId, {
    before: { role: before.role_key, overrides: sanitizeOverrides(before.permissions) },
    after: { role: access.roleKey, overrides: access.overrides },
  })
}

export async function setStaffStatus(userId: string, status: "active" | "suspended") {
  const { identity } = currentActor()
  if (userId === identity.userId) throw new TeamError(400, "self", "You can't suspend or reactivate yourself")
  const before = await requireStaff(userId)
  if (before.status === status) return
  if (status === "active" && before.is_shared_account && (await isEnforcementActiveSafe())) {
    throw new TeamError(409, "shared_retired", "The shared login has been retired and can't be reactivated here.")
  }
  const now = new Date().toISOString()
  const { error } = await db()
    .from("admin_staff")
    .update(
      status === "suspended"
        ? { status, suspended_at: now, suspended_by: identity.userId, updated_at: now }
        : { status, suspended_at: null, suspended_by: null, updated_at: now },
    )
    .eq("user_id", userId)
  if (error) mapDbError(error, "Couldn't change status")
  if (status === "suspended") await revokeAllStaffSessions(userId, "suspended", identity.userId)
  await audit(status === "suspended" ? "team.staff.suspend" : "team.staff.reactivate", userId, {})
}

export async function removeStaffAccess(userId: string) {
  const { identity } = currentActor()
  if (userId === identity.userId) throw new TeamError(400, "self", "You can't remove your own access")
  const before = await requireStaff(userId)
  const { error } = await db().from("admin_staff").delete().eq("user_id", userId)
  if (error) mapDbError(error, "Couldn't remove access")
  await revokeAllStaffSessions(userId, "access_removed", identity.userId)
  await audit("team.staff.remove", userId, { role: before.role_key })
}

export async function listStaffSessions(userId: string) {
  const { data, error } = await db()
    .from("admin_sessions")
    .select("id, created_at, expires_at, last_seen_at, revoked_at, revoked_reason, user_agent")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(20)
  if (error) mapDbError(error, "Couldn't load sessions")
  return data ?? []
}

export async function revokeSessions(userId: string, sessionId: string | null) {
  const { identity } = currentActor()
  if (sessionId) {
    const { data } = await db().from("admin_sessions").select("user_id").eq("id", sessionId).maybeSingle()
    if (!data || data.user_id !== userId) throw new TeamError(404, "not_found", "Session not found")
    await revokeStaffSession(sessionId, "revoked_by_admin", identity.userId)
  } else {
    await revokeAllStaffSessions(userId, "revoked_by_admin", identity.userId)
  }
  await audit("team.sessions.revoke", userId, { sessionId: sessionId ?? "all" })
}

/* Invitations */

export function hashInviteToken(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

function inviteEmailHtml(link: string, role: string, inviter: string) {
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2933">
  <p>${inviter} has invited you to the EatinOut admin team as <strong>${role}</strong>.</p>
  <p><a href="${link}" style="display:inline-block;padding:10px 18px;background:#0f766e;color:#ffffff;border-radius:6px;text-decoration:none">Accept invitation</a></p>
  <p style="color:#52606d;font-size:13px">This link expires in 7 days and can only be used once. If you weren't expecting it, ignore this email.</p>
</div>`
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

async function deliverInvite(email: string, token: string, origin: string, roleKey: string) {
  const { identity } = currentActor()
  const inviter = escapeHtml(`${identity.firstName} ${identity.lastName}`.trim() || "A Super Admin")
  const link = `${origin}/staff/accept-invite?token=${encodeURIComponent(token)}`
  try {
    await sendEmail(email, "You've been invited to the EatinOut admin team", inviteEmailHtml(link, roleName(roleKey), inviter))
  } catch (error) {
    console.error("Staff invitation email failed:", error instanceof Error ? error.message : "unknown")
    throw new TeamError(502, "email_failed", "The invitation was saved but the email couldn't be sent. Try resending.")
  }
}

export async function listInvitations() {
  const { data, error } = await db()
    .from("admin_invitations")
    .select("id, email, role_key, permissions, expires_at, send_count, last_sent_at, accepted_at, revoked_at, created_at, invited_by")
    .is("accepted_at", null)
    .is("revoked_at", null)
    .order("created_at", { ascending: false })
  if (error) mapDbError(error, "Couldn't load invitations")
  const now = Date.now()
  return (data ?? []).map((row) => ({
    id: row.id as string,
    email: row.email as string,
    roleKey: row.role_key as string,
    roleName: roleName(row.role_key as string),
    expiresAt: row.expires_at as string,
    expired: new Date(row.expires_at as string).getTime() <= now,
    sendCount: row.send_count as number,
    lastSentAt: row.last_sent_at as string,
    createdAt: row.created_at as string,
  }))
}

export async function createInvitation(body: { email?: unknown; roleKey?: unknown; permissions?: unknown }, origin: string) {
  const { identity } = currentActor()
  const email = normaliseEmail(body.email)
  const access = parseAccess(body)
  const client = db()

  const { data: existing } = await client.from("users").select(USER_COLUMNS).ilike("email", email).maybeSingle()
  if (existing) {
    const user = existing as StaffUserRow
    if (user.role !== "admin") {
      throw new TeamError(
        409,
        "customer_email",
        "This email belongs to a customer or restaurant account. Use a separate work email for staff access.",
      )
    }
    const { data: staff } = await client.from("admin_staff").select("user_id").eq("user_id", String(user.id)).maybeSingle()
    if (staff) throw new TeamError(409, "already_staff", "This person already has staff access")
  }

  // Replace any earlier pending invitation for this email so only one link is ever valid.
  await client
    .from("admin_invitations")
    .update({ revoked_at: new Date().toISOString(), revoked_by: identity.userId })
    .eq("email", email)
    .is("accepted_at", null)
    .is("revoked_at", null)

  const token = randomBytes(32).toString("base64url")
  const { data, error } = await client
    .from("admin_invitations")
    .insert({
      email,
      role_key: access.roleKey,
      permissions: access.overrides,
      token_hash: hashInviteToken(token),
      invited_by: identity.userId,
      expires_at: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
    })
    .select("id")
    .single()
  if (error || !data) mapDbError(error, "Couldn't create the invitation")
  await audit("team.invite.create", data.id as string, { email, role: access.roleKey, overrides: access.overrides })
  await deliverInvite(email, token, origin, access.roleKey)
  return { id: data.id as string }
}

export async function resendInvitation(id: string, origin: string) {
  const client = db()
  const { data: row, error } = await client
    .from("admin_invitations")
    .select("id, email, role_key, send_count, last_sent_at, accepted_at, revoked_at")
    .eq("id", id)
    .maybeSingle()
  if (error) mapDbError(error, "Couldn't load the invitation")
  if (!row || row.accepted_at || row.revoked_at) throw new TeamError(404, "not_found", "Invitation not found")
  if (Date.now() - new Date(row.last_sent_at as string).getTime() < INVITE_RESEND_COOLDOWN_MS) {
    throw new TeamError(429, "cooldown", "Wait a minute before resending")
  }
  if ((row.send_count as number) >= MAX_INVITE_SENDS) {
    throw new TeamError(429, "too_many", "This invitation has been sent too many times. Revoke it and invite again.")
  }
  // A fresh token invalidates the previous link.
  const token = randomBytes(32).toString("base64url")
  const { error: updateError } = await client
    .from("admin_invitations")
    .update({
      token_hash: hashInviteToken(token),
      send_count: (row.send_count as number) + 1,
      last_sent_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
    })
    .eq("id", id)
  if (updateError) mapDbError(updateError, "Couldn't resend the invitation")
  await audit("team.invite.resend", id, { email: row.email })
  await deliverInvite(row.email as string, token, origin, row.role_key as string)
}

export async function revokeInvitation(id: string) {
  const { identity } = currentActor()
  const { data, error } = await db()
    .from("admin_invitations")
    .update({ revoked_at: new Date().toISOString(), revoked_by: identity.userId })
    .eq("id", id)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .select("email")
  if (error) mapDbError(error, "Couldn't revoke the invitation")
  if (!data?.length) throw new TeamError(404, "not_found", "Invitation not found")
  await audit("team.invite.revoke", id, { email: data[0].email })
}

/* Activity log */

export type ActivityFilters = { actor?: string | null; module?: string | null; from?: string | null; to?: string | null }

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export async function queryActivity(filters: ActivityFilters, limit: number, before?: number | null) {
  let query = db()
    .from("admin_activity_log")
    .select("id, actor_user_id, actor_email, module, action, method, path, target_id, status_code, details, created_at")
    .order("id", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 5000))
  if (filters.actor) query = query.eq("actor_user_id", filters.actor.slice(0, 64))
  if (filters.module && /^[a-z_]{1,40}$/.test(filters.module)) query = query.eq("module", filters.module)
  if (filters.from && ISO_DATE.test(filters.from)) query = query.gte("created_at", `${filters.from}T00:00:00Z`)
  if (filters.to && ISO_DATE.test(filters.to)) query = query.lte("created_at", `${filters.to}T23:59:59.999Z`)
  if (before && Number.isSafeInteger(before)) query = query.lt("id", before)
  const { data, error } = await query
  if (error) mapDbError(error, "Couldn't load the activity log")
  return data ?? []
}

function csvCell(value: unknown) {
  let text = value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value)
  // Neutralise spreadsheet formulas.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function activityCsv(rows: Record<string, unknown>[]) {
  const columns = ["created_at", "actor_email", "actor_user_id", "module", "action", "method", "path", "target_id", "status_code", "details"]
  return [columns.join(","), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(","))].join("\r\n")
}
