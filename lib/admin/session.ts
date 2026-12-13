import jwt, { type JwtPayload } from "jsonwebtoken"
import { fullPermissions, resolvePermissions, roleName, type EffectivePermissions } from "./permissions"
import type { StaffRow, StaffSessionRow, StaffUserRow } from "./db"

export const STAFF_SESSION_HOURS = 12
export const STAFF_SESSION_SECONDS = STAFF_SESSION_HOURS * 60 * 60
export const STAFF_TOKEN_TYPE = "staff"
export const STAFF_MFA_COOKIE = "staff_mfa"
export const STAFF_MFA_TOKEN_TYPE = "staff_mfa"

/** The signing secret, or null when missing or too short. There is deliberately no fallback. */
export function getJwtSecret(): string | null {
  const secret = process.env.JWT_SECRET
  return typeof secret === "string" && secret.trim().length >= 16 ? secret : null
}

export type StaffIdentity = {
  userId: string
  email: string | null
  firstName: string
  lastName: string
  /** "legacy" until the staff migration runs: the previous single-admin behaviour. */
  mode: "staff" | "legacy"
  roleKey: string
  roleName: string
  isSharedAccount: boolean
  sessionId: string | null
  sessionExpiresAt: string | null
  permissions: EffectivePermissions
}

export type ResolveFailureCode =
  | "unavailable"
  | "no_token"
  | "invalid_token"
  | "not_admin"
  | "sign_in_again"
  | "session_ended"
  | "not_approved"
  | "suspended"
  | "not_admin_token"
  | "not_configured"

export type ResolveResult =
  | { ok: true; identity: StaffIdentity }
  | { ok: false; status: 401 | 403 | 503; code: ResolveFailureCode; message: string }

export type GuardDeps = {
  schemaReady(): Promise<boolean>
  getUser(id: string): Promise<StaffUserRow | null>
  getStaff(userId: string): Promise<StaffRow | null>
  getSession(id: string): Promise<StaffSessionRow | null>
  /** Omitted or throwing = enforcement treated as active (bootstrap sessions rejected). */
  enforcementActive?: () => Promise<boolean>
  now?: () => number
}

const FAILURES: Record<ResolveFailureCode, { status: 401 | 403 | 503; message: string }> = {
  unavailable: { status: 503, message: "Unauthorized - Authentication unavailable" },
  no_token: { status: 401, message: "Unauthorized - No token" },
  invalid_token: { status: 401, message: "Unauthorized - Invalid token" },
  not_admin: { status: 403, message: "Unauthorized - Not an admin" },
  // A valid sign-in with no admin claim (a customer). 403 is the existing admin API contract.
  not_admin_token: { status: 403, message: "Unauthorized - Not an admin" },
  // JWT_SECRET missing: the existing contract is 401. Database outages stay 503 ("unavailable").
  not_configured: { status: 401, message: "Unauthorized - Authentication unavailable" },
  sign_in_again: { status: 401, message: "Please sign in again with your email code" },
  session_ended: { status: 401, message: "Your session has ended. Please sign in again" },
  not_approved: { status: 403, message: "Your staff access has not been approved yet" },
  suspended: { status: 403, message: "Your staff access has been suspended" },
}

export function failure(code: ResolveFailureCode): Extract<ResolveResult, { ok: false }> {
  return { ok: false, code, ...FAILURES[code] }
}

/**
 * The single source of truth for "is this request from an active, approved staff member".
 * Token checks run before any database access, so rejected tokens never reach the database.
 */
export async function resolveStaffToken(token: string | undefined, deps: GuardDeps): Promise<ResolveResult> {
  const secret = getJwtSecret()
  if (!secret) return failure("not_configured")
  if (!token) return failure("no_token")

  let decoded: string | JwtPayload
  try {
    decoded = jwt.verify(token, secret, { algorithms: ["HS256"] })
  } catch {
    return failure("invalid_token")
  }
  if (typeof decoded !== "object" || decoded === null || decoded.role !== "admin") return failure("not_admin_token")
  const userId = decoded.userId
  if ((typeof userId !== "string" && typeof userId !== "number") || String(userId).length === 0) {
    return failure("invalid_token")
  }
  const id = String(userId)

  let ready: boolean
  try {
    ready = await deps.schemaReady()
  } catch {
    return failure("unavailable")
  }

  try {
    if (!ready) {
      const user = await deps.getUser(id)
      if (!user || user.role !== "admin" || user.is_deleted) return failure("not_admin")
      return {
        ok: true,
        identity: {
          userId: id,
          email: user.email,
          firstName: user.first_name ?? "",
          lastName: user.last_name ?? "",
          mode: "legacy",
          roleKey: "super_admin",
          roleName: "Administrator",
          isSharedAccount: false,
          sessionId: null,
          sessionExpiresAt: null,
          permissions: fullPermissions(),
        },
      }
    }

    // Only tokens minted by the email-code verification step carry these claims. Tokens from
    // customer login, social sign-in, refresh-session or anything issued before this release do not.
    const sessionId = typeof decoded.sid === "string" ? decoded.sid : null
    const amr = Array.isArray(decoded.amr) ? decoded.amr : []
    const viaOtp = amr.includes("otp")
    const viaBootstrap = !viaOtp && amr.includes("bootstrap")
    if (decoded.typ !== STAFF_TOKEN_TYPE || !sessionId || (!viaOtp && !viaBootstrap)) return failure("sign_in_again")

    const [user, staff, session] = await Promise.all([
      deps.getUser(id),
      deps.getStaff(id),
      deps.getSession(sessionId),
    ])
    if (!user || user.role !== "admin" || user.is_deleted) return failure("not_admin")
    if (!staff) return failure("not_approved")
    if (staff.status !== "active") return failure("suspended")

    if (viaBootstrap) {
      if (!staff.is_shared_account) return failure("sign_in_again")
      let enforced = true
      try {
        enforced = deps.enforcementActive ? await deps.enforcementActive() : true
      } catch {
        enforced = true
      }
      if (enforced) return failure("sign_in_again")
    }

    const now = deps.now?.() ?? Date.now()
    if (
      !session ||
      session.user_id !== id ||
      session.revoked_at ||
      new Date(session.expires_at).getTime() <= now
    ) {
      return failure("session_ended")
    }

    return {
      ok: true,
      identity: {
        userId: id,
        email: user.email,
        firstName: user.first_name ?? "",
        lastName: user.last_name ?? "",
        mode: "staff",
        roleKey: staff.role_key,
        roleName: roleName(staff.role_key),
        isSharedAccount: staff.is_shared_account,
        sessionId,
        sessionExpiresAt: session.expires_at,
        permissions: resolvePermissions(staff.role_key, staff.permissions),
      },
    }
  } catch {
    return failure("unavailable")
  }
}

export function signStaffToken(claims: {
  userId: string
  email: string | null
  firstName: string
  lastName: string
  sessionId: string
  method?: "otp" | "bootstrap"
}) {
  const secret = getJwtSecret()
  if (!secret) throw new Error("JWT_SECRET is not configured")
  return jwt.sign(
    {
      userId: claims.userId,
      email: claims.email,
      role: "admin",
      firstName: claims.firstName,
      lastName: claims.lastName,
      typ: STAFF_TOKEN_TYPE,
      sid: claims.sessionId,
      amr: claims.method === "bootstrap" ? ["pwd", "bootstrap"] : ["pwd", "otp"],
    },
    secret,
    { algorithm: "HS256", expiresIn: STAFF_SESSION_SECONDS },
  )
}

export function signMfaToken(userId: string, challengeId: string) {
  const secret = getJwtSecret()
  if (!secret) throw new Error("JWT_SECRET is not configured")
  return jwt.sign({ typ: STAFF_MFA_TOKEN_TYPE, uid: userId, cid: challengeId }, secret, {
    algorithm: "HS256",
    expiresIn: 10 * 60,
  })
}

export function readMfaToken(token: string | undefined): { userId: string; challengeId: string } | null {
  const secret = getJwtSecret()
  if (!secret || !token) return null
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] })
    if (typeof decoded !== "object" || decoded === null || decoded.typ !== STAFF_MFA_TOKEN_TYPE) return null
    if (typeof decoded.uid !== "string" || typeof decoded.cid !== "string") return null
    return { userId: decoded.uid, challengeId: decoded.cid }
  } catch {
    return null
  }
}

/** Reads the session id from a token without trusting it for authorisation (used on logout only). */
export function peekSessionId(token: string | undefined): { userId: string; sessionId: string } | null {
  const secret = getJwtSecret()
  if (!secret || !token) return null
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"], ignoreExpiration: true })
    if (typeof decoded !== "object" || decoded === null || typeof decoded.sid !== "string") return null
    return { userId: String(decoded.userId), sessionId: decoded.sid }
  } catch {
    return null
  }
}

export const staffCookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge,
})
