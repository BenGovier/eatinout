import type { EffectivePermissions, PermissionOverrides } from "@/lib/admin/permissions"

export type StaffMember = {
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

export type Invitation = {
  id: string
  email: string
  roleKey: string
  roleName: string
  expiresAt: string
  expired: boolean
  sendCount: number
  lastSentAt: string
  createdAt: string
}

export type ActivityEntry = {
  id: number
  actor_user_id: string | null
  actor_email: string | null
  module: string
  action: string
  method: string | null
  path: string | null
  target_id: string | null
  status_code: number | null
  details: Record<string, unknown> | null
  created_at: string
}

export type StaffSessionInfo = {
  id: string
  created_at: string
  expires_at: string
  last_seen_at: string | null
  revoked_at: string | null
  user_agent: string | null
}

export class TeamApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

async function parse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.success === false) {
    throw new TeamApiError(body.message || "Something went wrong", res.status)
  }
  return body as T
}

export const teamFetcher = <T,>(url: string) => fetch(url, { cache: "no-store" }).then((res) => parse<T>(res))

export function teamRequest<T = { success: true }>(method: "POST" | "PATCH" | "DELETE", url: string, body?: unknown) {
  return fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then((res) => parse<T>(res))
}

export function formatDateTime(value: string | null | undefined) {
  if (!value) return "Never"
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
}
