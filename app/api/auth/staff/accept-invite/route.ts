import { randomBytes } from "node:crypto"
import bcrypt from "bcryptjs"
import { NextResponse } from "next/server"
import { logAdminActivity } from "@/lib/admin/activity"
import { clientIp, db, hashIp, isStaffSchemaReady, USER_COLUMNS, type StaffUserRow } from "@/lib/admin/db"
import { isSameOrigin } from "@/lib/admin/guard"
import { roleName } from "@/lib/admin/permissions"
import { hashInviteToken } from "@/lib/admin/team"

export const dynamic = "force-dynamic"

const MIN_PASSWORD = 10
const MAX_PASSWORD_BYTES = 72

type InviteRow = {
  id: string
  email: string
  role_key: string
  permissions: Record<string, unknown>
  invited_by: string | null
  expires_at: string
  accepted_at: string | null
  revoked_at: string | null
}

function json(status: number, message: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ success: status < 400, message, ...extra }, { status })
}

async function findInvitation(token: unknown): Promise<InviteRow | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null
  const { data } = await db()
    .from("admin_invitations")
    .select("id, email, role_key, permissions, invited_by, expires_at, accepted_at, revoked_at")
    .eq("token_hash", hashInviteToken(token))
    .maybeSingle()
  const row = data as InviteRow | null
  if (!row || row.accepted_at || row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) return null
  return row
}

async function findUser(email: string): Promise<(StaffUserRow & { password_hash?: string | null }) | null> {
  const { data } = await db()
    .from("users")
    .select(`${USER_COLUMNS}, password_hash`)
    .ilike("email", email)
    .maybeSingle()
  return (data as (StaffUserRow & { password_hash?: string | null }) | null) ?? null
}

const INVALID = "This invitation link is invalid or has expired. Ask a Super Admin to send a new one."

export async function GET(req: Request) {
  if (!(await isStaffSchemaReady().catch(() => false))) return json(404, INVALID)
  const invite = await findInvitation(new URL(req.url).searchParams.get("token"))
  if (!invite) return json(404, INVALID)
  const user = await findUser(invite.email)
  if (user && user.role !== "admin") return json(409, "This email belongs to a customer account. Ask for an invite to a work email.")
  return json(200, "ok", { email: invite.email, roleName: roleName(invite.role_key), hasAccount: Boolean(user), needsPassword: !user?.password_hash })
}

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return json(403, "Forbidden")
  if (!(await isStaffSchemaReady().catch(() => false))) return json(404, INVALID)

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json(400, "Invalid request")
  }
  const invite = await findInvitation(body.token)
  if (!invite) return json(404, INVALID)
  const password = typeof body.password === "string" ? body.password : ""
  const existing = await findUser(invite.email)
  const client = db()

  let userId: string
  if (existing) {
    if (existing.role !== "admin" || existing.is_deleted) {
      return json(409, "This email belongs to a customer account. Ask for an invite to a work email.")
    }
    if (existing.password_hash) {
      if (!(await bcrypt.compare(password, existing.password_hash))) {
        return json(401, "That password doesn't match the existing account for this email.")
      }
    } else if (password.length < MIN_PASSWORD || Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
      return json(400, `Use a password of at least ${MIN_PASSWORD} characters (and no more than 72 bytes).`)
    }
    userId = String(existing.id)
  } else {
    const firstName = typeof body.firstName === "string" ? body.firstName.trim() : ""
    const lastName = typeof body.lastName === "string" ? body.lastName.trim() : ""
    if (!firstName || !lastName || firstName.length > 60 || lastName.length > 60) {
      return json(400, "Enter your first and last name")
    }
    if (password.length < MIN_PASSWORD || Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
      return json(400, `Use a password of at least ${MIN_PASSWORD} characters (and no more than 72 bytes).`)
    }
    userId = randomBytes(12).toString("hex")
  }

  // Claim the invitation first so two concurrent submissions can't both succeed.
  const { data: claimed } = await client
    .from("admin_invitations")
    .update({ accepted_at: new Date().toISOString() })
    .eq("id", invite.id)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .select("id")
  if (!claimed?.length) return json(404, INVALID)

  const release = () => client.from("admin_invitations").update({ accepted_at: null }).eq("id", invite.id)

  if (!existing) {
    const { error } = await client.from("users").insert({
      id: userId,
      first_name: body.firstName && String(body.firstName).trim(),
      last_name: body.lastName && String(body.lastName).trim(),
      email: invite.email,
      password_hash: await bcrypt.hash(password, 10),
      role: "admin",
      subscription_status: "inactive",
      is_trialing: false,
      has_subscribed_before: false,
      // The invitation link was delivered to this address, which proves ownership.
      email_verified_at: new Date().toISOString(),
    })
    if (error) {
      console.error("Staff invite: user creation failed:", error.message)
      await release()
      return json(500, "We couldn't create your account. Please try again.")
    }
  }

  const { error: staffError } = await client.from("admin_staff").insert({
    user_id: userId,
    role_key: invite.role_key,
    permissions: invite.permissions ?? {},
    status: "active",
    invited_by: invite.invited_by,
    approved_at: new Date().toISOString(),
  })
  if (staffError && staffError.code !== "23505") {
    console.error("Staff invite: staff row failed:", staffError.message)
    await release()
    return json(500, "We couldn't activate your access. Please try again.")
  }
  await client.from("admin_invitations").update({ accepted_user_id: userId }).eq("id", invite.id)

  await logAdminActivity({
    actorUserId: userId,
    actorEmail: invite.email,
    module: "team",
    action: "team.invite.accept",
    method: "POST",
    path: "/api/auth/staff/accept-invite",
    targetId: invite.id,
    statusCode: 200,
    details: { role: invite.role_key, newAccount: !existing },
    ipHash: hashIp(clientIp(req.headers)),
  })

  return json(200, "Your staff access is ready. Sign in with your email and password.")
}
