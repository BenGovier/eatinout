import type { ReactNode } from "react"
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { compareCounts } from "@/lib/admin-insights/metrics"
import { cn } from "@/lib/utils"
import { formatNumber, formatPercent } from "./format"

export type MetricScope = "now" | "period" | "lifetime"

const scopeLabels: Record<MetricScope, string> = { now: "Now", period: "In period", lifetime: "All time" }

type MetricTileProps = {
  label: string
  value: number | null | undefined
  loading?: boolean
  scope: MetricScope
  /** Previous-period value, shown only for date-filtered metrics with real history. */
  previous?: number
  previousLabel?: string
  /** Which direction counts as good for the delta colour. */
  goodDirection?: "up" | "down" | "neutral"
  hint?: ReactNode
  className?: string
}

export function DeltaBadge({
  current,
  previous,
  goodDirection = "up",
}: {
  current: number
  previous: number
  goodDirection?: "up" | "down" | "neutral"
}) {
  const comparison = compareCounts(current, previous)

  if (comparison.kind === "flat") {
    return (
      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground ring-1 ring-inset ring-border">
        <Minus aria-hidden className="size-3" />
        No change
      </span>
    )
  }

  const rising = comparison.delta > 0
  const good = goodDirection === "neutral" ? null : rising === (goodDirection === "up")
  const Icon = rising ? ArrowUpRight : ArrowDownRight
  const text =
    comparison.kind === "new"
      ? `+${formatNumber(comparison.delta)} from 0`
      : `${rising ? "+" : "−"}${formatPercent(Math.abs(comparison.percent))}`

  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-medium tabular-nums",
        good === null && "bg-muted text-muted-foreground",
        good === true && "bg-admin-success-soft text-admin-success-foreground",
        good === false && "bg-admin-danger-soft text-admin-danger-foreground",
      )}
    >
      <Icon aria-hidden className="size-3" />
      <span className="sr-only">{rising ? "Up" : "Down"}</span>
      {text}
    </span>
  )
}

export function MetricTile({
  label,
  value,
  loading,
  scope,
  previous,
  previousLabel,
  goodDirection = "up",
  hint,
  className,
}: MetricTileProps) {
  const available = typeof value === "number"
  return (
    <div className={cn("flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-4 text-card-foreground", className)}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-pretty text-[13px] font-medium leading-snug text-muted-foreground">{label}</p>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {scopeLabels[scope]}
        </span>
      </div>

      {loading && !available ? (
        <Skeleton className="h-7 w-20" />
      ) : available ? (
        <p className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">{formatNumber(value)}</p>
      ) : (
        <p className="text-sm font-medium text-muted-foreground">Unavailable</p>
      )}

      {available && typeof previous === "number" ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <DeltaBadge current={value} previous={previous} goodDirection={goodDirection} />
          <span className="text-xs tabular-nums text-muted-foreground">
            {formatNumber(previous)} {previousLabel ?? "previous period"}
          </span>
        </div>
      ) : null}

      {hint && (available || !loading) ? <div className="text-xs leading-relaxed text-muted-foreground">{hint}</div> : null}
    </div>
  )
}
