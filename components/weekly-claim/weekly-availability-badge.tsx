import { cn } from "@/lib/utils"
import {
  getWeeklyAvailabilityLabel,
  isWeeklyAvailability,
  type WeeklyAvailability,
} from "@/lib/weekly-availability-shared"

/** Server-provided weekly availability, or undefined for offers without a weekly allocation. */
export function getOfferWeeklyAvailability(offer: unknown): WeeklyAvailability | undefined {
  if (!offer || typeof offer !== "object") return undefined
  const value = (offer as { weeklyAvailability?: unknown }).weeklyAvailability
  return isWeeklyAvailability(value) ? value : undefined
}

interface WeeklyAvailabilityBadgeProps {
  availability: WeeklyAvailability | null | undefined
  variant?: "pill" | "text"
  className?: string
}

export function WeeklyAvailabilityBadge({ availability, variant = "pill", className }: WeeklyAvailabilityBadgeProps) {
  const label = getWeeklyAvailabilityLabel(availability)
  if (!label) return null

  const highlight = label.tone === "highlight"

  if (variant === "text") {
    return (
      <span
        className={cn("text-xs font-semibold", highlight ? "text-red-600" : "text-gray-500", className)}
      >
        {label.text}
      </span>
    )
  }

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold leading-tight",
        highlight ? "bg-red-600 text-white" : "bg-gray-100 text-gray-700",
        className
      )}
    >
      {label.text}
    </span>
  )
}
