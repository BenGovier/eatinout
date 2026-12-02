"use client"

import useSWR from "swr"
import { cn } from "@/lib/utils"
import type { ClaimPreview } from "./types"
import { getWeeklyAvailabilityLabel } from "@/lib/weekly-availability-shared"

export type AvailabilityView =
  | { kind: "available"; remaining: number; total: number }
  | { kind: "sold_out" }
  | { kind: "paused" }
  | { kind: "already_claimed" }
  | { kind: "error" }
  | { kind: "hidden" }

const HIDDEN: AvailabilityView = { kind: "hidden" }

export const claimPreviewKey = (offerId: string) =>
  `/api/wallet/claim-preview?offerId=${encodeURIComponent(offerId)}`

class AvailabilityError extends Error {}

// The preview endpoint is read-only: it never reserves or claims anything.
async function fetchAvailability(url: string): Promise<ClaimPreview | null> {
  const res = await fetch(url, { cache: "no-store" })
  // Not a weekly offer, not found, or not a customer: show nothing.
  if ([401, 403, 404, 409].includes(res.status)) return null
  if (!res.ok) throw new AvailabilityError(`Availability check failed (${res.status})`)
  const data = (await res.json().catch(() => null)) as ClaimPreview | null
  if (!data || typeof data.status !== "string") throw new AvailabilityError("Invalid availability response")
  return data
}

export function describeAvailability(preview: ClaimPreview | null | undefined): AvailabilityView {
  // Before the weekly system's cutover, offers use the legacy claim path and
  // there is no authoritative weekly count to show.
  if (!preview || preview.cutoverActive !== true) return HIDDEN
  switch (preview.status) {
    case "available": {
      const total = Number(preview.weeklyLimit)
      const remaining = Number(preview.remaining)
      if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(remaining) || remaining <= 0) return HIDDEN
      return { kind: "available", remaining: Math.min(remaining, total), total }
    }
    case "sold_out":
      return { kind: "sold_out" }
    case "claims_closed":
      return { kind: "paused" }
    case "already_claimed":
      return { kind: "already_claimed" }
    case "availability_error":
      return { kind: "error" }
    default:
      return HIDDEN
  }
}

export function useWeeklyAvailability(offerId: string | null | undefined, enabled: boolean) {
  const key = enabled && offerId ? claimPreviewKey(offerId) : null
  const { data, error, mutate } = useSWR(key, fetchAvailability, {
    revalidateOnFocus: false,
    dedupingInterval: 5_000,
    shouldRetryOnError: false,
  })

  const view: AvailabilityView = !key ? HIDDEN : error ? { kind: "error" } : describeAvailability(data)
  return { view, retry: () => mutate() }
}

interface WeeklyAvailabilityProps {
  view: AvailabilityView
  /** Compact rows sit inside a clickable card, so they never render their own buttons. */
  compact?: boolean
  onRetry?: () => void
  className?: string
  replenishesMonday?: boolean
}

export function WeeklyAvailability({
  view,
  compact = false,
  onRetry,
  className,
  replenishesMonday = false,
}: WeeklyAvailabilityProps) {
  if (view.kind === "hidden") return null

  if (view.kind === "available") {
    const isLast = view.remaining === 1
    const percent = Math.max(4, Math.round((view.remaining / view.total) * 100))
    return (
      <span role="status" className={cn("flex w-full flex-col gap-1.5", className)}>
        <span className={cn("font-bold text-primary", compact ? "text-sm" : "text-base")}>
          {getWeeklyAvailabilityLabel({ state: "available", remaining: view.remaining, total: view.total })?.text ??
            (isLast ? "Last voucher available!" : `${view.remaining} vouchers left this week`)}
        </span>
        <span className="block h-1 w-full overflow-hidden rounded-full bg-primary/15" aria-hidden="true">
          <span className="block h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
        </span>
        <span className="text-xs font-medium text-dark-ink/60">
          {view.remaining} of {view.total} remaining
        </span>
      </span>
    )
  }

  const message =
    view.kind === "sold_out"
      ? replenishesMonday
        ? "All claimed this week \u2014 more Monday"
        : "All claimed this week"
      : view.kind === "paused"
        ? "More vouchers coming soon"
        : view.kind === "already_claimed"
          ? "Already in your wallet"
          : "Unable to check availability."

  return (
    <span
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-x-1.5 font-semibold",
        compact ? "text-sm" : "text-base",
        view.kind === "already_claimed" ? "text-primary" : "text-dark-ink/75",
        className
      )}
    >
      {message}
      {view.kind === "error" &&
        (compact || !onRetry ? (
          <span>Try again.</span>
        ) : (
          <button
            type="button"
            onClick={onRetry}
            className="font-semibold text-primary underline underline-offset-2 hover:text-primary/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Try again.
          </button>
        ))}
    </span>
  )
}
