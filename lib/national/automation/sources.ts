import { normaliseSourceUrl } from "./source-url"
import { MAX_IMAGE_HOSTS, normaliseImageHosts } from "./image-hosts"

export const SOURCE_TYPES = ["official_page", "affiliate_feed"] as const
export type SourceType = (typeof SOURCE_TYPES)[number]
/** Affiliate feeds are modelled in the schema but cannot be added until a feed integration exists. */
export const SUPPORTED_SOURCE_TYPES: readonly SourceType[] = ["official_page"]

export const SOURCE_STATUSES = ["pending_verification", "active", "paused"] as const
export type SourceStatus = (typeof SOURCE_STATUSES)[number]

/** Live offers are monitored at least daily, so no source is scanned less often than every 24 hours. */
export const SCAN_FREQUENCIES_HOURS = [6, 12, 24] as const

export const MAX_LABEL_LENGTH = 120
export const MAX_NOTE_LENGTH = 1000
export const MIN_VERIFICATION_NOTE_LENGTH = 10

export const SOURCE_COLUMNS =
  "id, brand_id, source_type, url, allowed_host, label, status, permission_verified, terms_verified, verification_note, verified_by, verified_at, scan_frequency_hours, next_scan_at, last_scan_at, last_success_at, consecutive_failures, last_error_code, discovered_offer_count, image_reuse_authorised, image_hosts, created_at, updated_at"

export type OfferSource = {
  id: string
  brand_id: string
  source_type: SourceType
  url: string
  allowed_host: string
  label: string | null
  status: SourceStatus
  permission_verified: boolean
  terms_verified: boolean
  verification_note: string | null
  verified_by: string | null
  verified_at: string | null
  scan_frequency_hours: number
  next_scan_at: string | null
  last_scan_at: string | null
  last_success_at: string | null
  consecutive_failures: number
  last_error_code: string | null
  discovered_offer_count: number | null
  image_reuse_authorised: boolean
  image_hosts: string[]
  created_at: string
  updated_at: string
}

export type SourceHealth = "pending" | "paused" | "not_scanned" | "healthy" | "degraded" | "failing"

export function sourceHealth(source: Pick<OfferSource, "status" | "last_scan_at" | "consecutive_failures">): SourceHealth {
  if (source.status === "pending_verification") return "pending"
  if (source.status === "paused") return "paused"
  if (!source.last_scan_at) return "not_scanned"
  if (source.consecutive_failures >= 3) return "failing"
  if (source.consecutive_failures >= 1) return "degraded"
  return "healthy"
}

type Errors = Record<string, string>

function optionalText(value: unknown, max: number, field: string, errors: Errors): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== "string") {
    errors[field] = "Must be text"
    return null
  }
  const trimmed = value.trim()
  if (trimmed.length > max) errors[field] = `Must be ${max} characters or fewer`
  return trimmed || null
}

function frequency(value: unknown, errors: Errors): number {
  if (value === undefined) return 24
  if (!SCAN_FREQUENCIES_HOURS.includes(value as (typeof SCAN_FREQUENCIES_HOURS)[number])) {
    errors.scan_frequency_hours = "Choose a listed scan frequency"
  }
  return value as number
}

export type NewSourceInput = {
  brand_id: string
  url: string
  allowed_host: string
  source_type: SourceType
  label: string | null
  scan_frequency_hours: number
}

export function validateNewSource(body: unknown): { ok: true; value: NewSourceInput } | { ok: false; errors: Errors } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, errors: { form: "Invalid request" } }
  const input = body as Record<string, unknown>
  const errors: Errors = {}

  const brandId = typeof input.brand_id === "string" ? input.brand_id.trim() : ""
  if (!brandId || brandId.length > 100) errors.brand_id = "Select a brand"

  const sourceType = input.source_type ?? "official_page"
  if (!SOURCE_TYPES.includes(sourceType as SourceType)) errors.source_type = "Unknown source type"
  else if (!SUPPORTED_SOURCE_TYPES.includes(sourceType as SourceType)) {
    errors.source_type = "Affiliate feeds are not supported yet"
  }

  const url = normaliseSourceUrl(input.url)
  if (!url.ok) errors.url = url.error

  const label = optionalText(input.label, MAX_LABEL_LENGTH, "label", errors)
  const scanFrequency = frequency(input.scan_frequency_hours, errors)

  if (Object.keys(errors).length || !url.ok) return { ok: false, errors }
  return {
    ok: true,
    value: {
      brand_id: brandId,
      url: url.url,
      allowed_host: url.host,
      source_type: sourceType as SourceType,
      label,
      scan_frequency_hours: scanFrequency,
    },
  }
}

export type SourceChange =
  | { action: "verify"; changes: Partial<OfferSource>; auditAction: "source.verification_updated" }
  | { action: "set_status"; changes: Partial<OfferSource>; auditAction: "source.status_changed" }
  | { action: "update"; changes: Partial<OfferSource>; auditAction: "source.updated" }
  | { action: "image_policy"; changes: Partial<OfferSource>; auditAction: "source.image_policy_updated" }

/**
 * Turns a PATCH body into the column changes for one source. Verification and activation rules live
 * here so the route and the tests share them; the database constraint is the final guard.
 */
export function planSourceChange(
  current: OfferSource,
  body: unknown,
  adminId: string,
  now: Date,
): { ok: true; plan: SourceChange } | { ok: false; status: number; errors: Errors } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, errors: { form: "Invalid request" } }
  }
  const input = body as Record<string, unknown>
  const errors: Errors = {}

  if (input.action === "verify") {
    if (typeof input.permission_verified !== "boolean") errors.permission_verified = "Must be yes or no"
    if (typeof input.terms_verified !== "boolean") errors.terms_verified = "Must be yes or no"
    const note = optionalText(input.verification_note, MAX_NOTE_LENGTH, "verification_note", errors)
    const fullyVerified = input.permission_verified === true && input.terms_verified === true
    if (fullyVerified && (!note || note.length < MIN_VERIFICATION_NOTE_LENGTH)) {
      errors.verification_note = `Describe how permission and terms were checked (at least ${MIN_VERIFICATION_NOTE_LENGTH} characters)`
    }
    if (Object.keys(errors).length) return { ok: false, status: 422, errors }

    const changes: Partial<OfferSource> = {
      permission_verified: input.permission_verified as boolean,
      terms_verified: input.terms_verified as boolean,
      verification_note: note,
      verified_by: fullyVerified ? adminId : null,
      verified_at: fullyVerified ? now.toISOString() : null,
    }
    if (!fullyVerified && current.status === "active") changes.status = "pending_verification"
    return { ok: true, plan: { action: "verify", changes, auditAction: "source.verification_updated" } }
  }

  if (input.action === "set_status") {
    const status = input.status
    if (status !== "active" && status !== "paused") {
      return { ok: false, status: 422, errors: { status: "Status must be active or paused" } }
    }
    if (status === "active") {
      if (!current.permission_verified || !current.terms_verified || !current.verified_at) {
        return { ok: false, status: 422, errors: { status: "Record permission and terms verification before enabling" } }
      }
      if (!SUPPORTED_SOURCE_TYPES.includes(current.source_type)) {
        return { ok: false, status: 422, errors: { status: "This source type cannot be enabled yet" } }
      }
    }
    if (status === "paused" && current.status === "pending_verification") {
      return { ok: false, status: 422, errors: { status: "Only enabled sources can be paused" } }
    }
    if (status === current.status) return { ok: false, status: 409, errors: { status: `Source is already ${status}` } }
    return { ok: true, plan: { action: "set_status", changes: { status }, auditAction: "source.status_changed" } }
  }

  if (input.action === "update") {
    const changes: Partial<OfferSource> = {}
    if ("label" in input) changes.label = optionalText(input.label, MAX_LABEL_LENGTH, "label", errors)
    if ("scan_frequency_hours" in input) changes.scan_frequency_hours = frequency(input.scan_frequency_hours, errors)
    if ("url" in input) {
      const url = normaliseSourceUrl(input.url)
      if (!url.ok) errors.url = url.error
      else if (url.url !== current.url) {
        // A different page needs its own permission and terms check, so the source drops back to pending.
        Object.assign(changes, {
          url: url.url,
          allowed_host: url.host,
          status: "pending_verification",
          permission_verified: false,
          terms_verified: false,
          verification_note: null,
          verified_by: null,
          verified_at: null,
          image_reuse_authorised: false,
          image_hosts: [],
          consecutive_failures: 0,
          last_error_code: null,
        } satisfies Partial<OfferSource>)
      }
    }
    for (const key of Object.keys(input)) {
      if (!["action", "label", "scan_frequency_hours", "url"].includes(key)) errors[key] = "This field cannot be changed"
    }
    if (Object.keys(errors).length) return { ok: false, status: 422, errors }
    if (!Object.keys(changes).length) return { ok: false, status: 422, errors: { form: "Nothing to update" } }
    return { ok: true, plan: { action: "update", changes, auditAction: "source.updated" } }
  }

  if (input.action === "image_policy") {
    const changes: Partial<OfferSource> = {}
    if ("image_reuse_authorised" in input) {
      if (typeof input.image_reuse_authorised !== "boolean") errors.image_reuse_authorised = "Must be yes or no"
      else changes.image_reuse_authorised = input.image_reuse_authorised
    }
    if ("image_hosts" in input) {
      const hosts = normaliseImageHosts(input.image_hosts)
      if (!hosts.ok) errors.image_hosts = `Enter up to ${MAX_IMAGE_HOSTS} exact hostnames, such as images.example.com`
      else changes.image_hosts = hosts.hosts.filter((host) => host !== current.allowed_host)
    }
    for (const key of Object.keys(input)) {
      if (!["action", "image_reuse_authorised", "image_hosts"].includes(key)) errors[key] = "This field cannot be changed"
    }
    const reuse = changes.image_reuse_authorised ?? current.image_reuse_authorised
    if (reuse && changes.image_reuse_authorised === true && (!current.permission_verified || !current.verified_at)) {
      errors.image_reuse_authorised = "Record source permission before authorising image reuse"
    }
    if (Object.keys(errors).length) return { ok: false, status: 422, errors }
    if (!Object.keys(changes).length) return { ok: false, status: 422, errors: { form: "Nothing to update" } }
    return { ok: true, plan: { action: "image_policy", changes, auditAction: "source.image_policy_updated" } }
  }

  return { ok: false, status: 400, errors: { action: "Unknown action" } }
}
