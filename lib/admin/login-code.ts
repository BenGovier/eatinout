import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto"
import sendEmail from "@/lib/sendEmail"
import { logAdminActivity } from "./activity"
import { db, displayName, type StaffRow, type StaffUserRow } from "./db"
import { roleName } from "./permissions"
import { STAFF_SESSION_SECONDS, signStaffToken } from "./session"

export const CODE_TTL_MS = 10 * 60 * 1000
export const MAX_ATTEMPTS = 5
export const RESEND_COOLDOWN_MS = 60 * 1000
export const MAX_SENDS = 5
export const MAX_CHALLENGES_PER_HOUR = 8

export class StaffLoginError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterSeconds?: number,
  ) {
    super(message)
  }
}

function hmacSecret() {
  const secret = process.env.EMAIL_OTP_HMAC_SECRET
  if (!secret || secret.trim().length < 16) {
    throw new StaffLoginError(503, "unavailable", "Staff sign-in is temporarily unavailable")
  }
  return secret
}

export function hashCode(challengeId: string, code: string) {
  return createHmac("sha256", hmacSecret()).update(`staff-login:${challengeId}:${code}`).digest("hex")
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function newCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0")
}

export function maskEmail(email: string) {
  const [local, domain] = email.split("@")
  if (!domain) return email
  return `${local.slice(0, 2)}${"•".repeat(Math.max(1, local.length - 2))}@${domain}`
}

function codeEmailHtml(code: string) {
  return `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;color:#1f2937">
  <h2 style="margin:0 0 12px">Your EatinOut staff sign-in code</h2>
  <p style="margin:0 0 16px">Enter this code to finish signing in to the admin portal. It expires in 10 minutes.</p>
  <p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:0 0 16px">${code}</p>
  <p style="margin:0;color:#6b7280;font-size:13px">If you did not just sign in, someone may know your password. Reset it and tell a Super Admin.</p>
</div>`
}

async function deliver(email: string, code: string) {
  await sendEmail(email, `${code} is your EatinOut staff sign-in code`, codeEmailHtml(code))
}

/** Called after a correct password for a staff account. Returns the challenge id for the pending cookie. */
export async function startStaffChallenge(user: StaffUserRow, ipHash: string | null): Promise<string> {
  if (!user.email) throw new StaffLoginError(400, "no_email", "This staff account has no email address")
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { count, error: countError } = await db()
    .from("admin_login_challenges")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gte("created_at", since)
  if (countError) throw new StaffLoginError(503, "unavailable", "Staff sign-in is temporarily unavailable")
  if ((count ?? 0) >= MAX_CHALLENGES_PER_HOUR) {
    throw new StaffLoginError(429, "rate_limited", "Too many sign-in attempts. Try again in an hour.", 3600)
  }

  const id = randomUUID()
  const code = newCode()
  const { error } = await db()
    .from("admin_login_challenges")
    .insert({
      id,
      user_id: user.id,
      code_hash: hashCode(id, code),
      expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
      ip_hash: ipHash,
    })
  if (error) throw new StaffLoginError(503, "unavailable", "Staff sign-in is temporarily unavailable")

  try {
    await deliver(user.email, code)
  } catch {
    throw new StaffLoginError(502, "email_failed", "We couldn't send your sign-in code. Please try again.")
  }
  return id
}

type ChallengeRow = {
  id: string
  user_id: string
  code_hash: string
  expires_at: string
  attempts: number
  send_count: number
  last_sent_at: string
  consumed_at: string | null
}

async function loadChallenge(userId: string, challengeId: string): Promise<ChallengeRow> {
  const { data, error } = await db()
    .from("admin_login_challenges")
    .select("id, user_id, code_hash, expires_at, attempts, send_count, last_sent_at, consumed_at")
    .eq("id", challengeId)
    .eq("user_id", userId)
    .maybeSingle()
  if (error) throw new StaffLoginError(503, "unavailable", "Staff sign-in is temporarily unavailable")
  if (!data || data.consumed_at) throw new StaffLoginError(401, "expired", "This sign-in has expired. Sign in again.")
  return data as ChallengeRow
}

export async function verifyStaffChallenge(userId: string, challengeId: string, code: string): Promise<void> {
  if (!/^\d{6}$/.test(code)) throw new StaffLoginError(400, "invalid_code", "Enter the 6-digit code")
  const row = await loadChallenge(userId, challengeId)
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw new StaffLoginError(401, "expired", "This code has expired. Send a new one.")
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    throw new StaffLoginError(429, "too_many_attempts", "Too many incorrect codes. Sign in again.")
  }

  if (!safeEqual(hashCode(row.id, code), row.code_hash)) {
    // Compare-and-set so parallel guesses cannot exceed the attempt limit.
    await db()
      .from("admin_login_challenges")
      .update({ attempts: row.attempts + 1 })
      .eq("id", row.id)
      .eq("attempts", row.attempts)
    const left = MAX_ATTEMPTS - row.attempts - 1
    throw new StaffLoginError(
      left > 0 ? 400 : 429,
      left > 0 ? "invalid_code" : "too_many_attempts",
      left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many incorrect codes. Sign in again.",
    )
  }

  const { data: consumed, error } = await db()
    .from("admin_login_challenges")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", row.id)
    .is("consumed_at", null)
    .select("id")
  if (error) throw new StaffLoginError(503, "unavailable", "Staff sign-in is temporarily unavailable")
  if (!consumed?.length) throw new StaffLoginError(401, "expired", "This sign-in has expired. Sign in again.")
}

export async function resendStaffChallenge(user: StaffUserRow, challengeId: string): Promise<number> {
  const row = await loadChallenge(user.id, challengeId)
  const wait = new Date(row.last_sent_at).getTime() + RESEND_COOLDOWN_MS - Date.now()
  if (wait > 0) {
    const seconds = Math.ceil(wait / 1000)
    throw new StaffLoginError(429, "cooldown", `Wait ${seconds} seconds before sending another code.`, seconds)
  }
  if (row.send_count >= MAX_SENDS) {
    throw new StaffLoginError(429, "too_many_sends", "Too many codes sent. Sign in again.")
  }
  if (!user.email) throw new StaffLoginError(400, "no_email", "This staff account has no email address")

  const code = newCode()
  const { data, error } = await db()
    .from("admin_login_challenges")
    .update({
      code_hash: hashCode(row.id, code),
      attempts: 0,
      send_count: row.send_count + 1,
      last_sent_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
    })
    .eq("id", row.id)
    .eq("send_count", row.send_count)
    .is("consumed_at", null)
    .select("id")
  if (error) throw new StaffLoginError(503, "unavailable", "Staff sign-in is temporarily unavailable")
  if (!data?.length) throw new StaffLoginError(409, "conflict", "A new code was just sent. Check your inbox.")

  try {
    await deliver(user.email, code)
  } catch {
    throw new StaffLoginError(502, "email_failed", "We couldn't send your sign-in code. Please try again.")
  }
  return Math.ceil(RESEND_COOLDOWN_MS / 1000)
}

/** Creates the 12-hour session row and the token that represents it. */
export async function createStaffSession(
  user: StaffUserRow,
  staff: StaffRow,
  meta: { ipHash: string | null; userAgent: string | null; method?: "otp" | "bootstrap" },
) {
  const method = meta.method ?? "otp"
  const now = Date.now()
  const expiresAt = new Date(now + STAFF_SESSION_SECONDS * 1000).toISOString()
  const { data, error } = await db()
    .from("admin_sessions")
    .insert({
      user_id: user.id,
      created_at: new Date(now).toISOString(),
      expires_at: expiresAt,
      ip_hash: meta.ipHash,
      user_agent: meta.userAgent?.slice(0, 400) ?? null,
      auth_method: method,
    })
    .select("id")
    .single()
  if (error || !data) throw new StaffLoginError(503, "unavailable", "Staff sign-in is temporarily unavailable")

  await db().from("admin_staff").update({ last_login_at: new Date(now).toISOString() }).eq("user_id", user.id)

  const token = signStaffToken({
    userId: user.id,
    email: user.email,
    firstName: user.first_name ?? "",
    lastName: user.last_name ?? "",
    sessionId: data.id as string,
    method,
  })

  await logAdminActivity({
    actorUserId: user.id,
    actorEmail: user.email,
    sessionId: data.id as string,
    ipHash: meta.ipHash,
    module: "auth",
    action: method === "bootstrap" ? "auth.sign_in_bootstrap" : "auth.sign_in",
    details: {
      method,
      name: displayName(user),
      role: roleName(staff.role_key),
      shared_account: staff.is_shared_account,
    },
  })

  return { token, expiresAt, sessionId: data.id as string }
}
