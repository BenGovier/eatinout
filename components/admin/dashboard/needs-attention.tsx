import Link from "next/link"
import { ChevronRight } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { formatNumber } from "./format"
import type { InsightState } from "./use-insight"

type AttentionItem = {
  key: string
  label: string
  detail: string
  href: string
  /** Null while loading, undefined when unavailable, string for a non-numeric state. */
  value: number | string | null | undefined
  severity: "warning" | "danger" | "info"
}

function itemValue<T>(state: { data?: { data: T }; error?: unknown; isLoading: boolean }, pick: (data: T) => number | string) {
  if (state.error) return undefined
  if (!state.data) return state.isLoading ? null : undefined
  return pick(state.data.data)
}

const severityClasses = {
  danger: "bg-admin-danger",
  warning: "bg-admin-warning",
  info: "bg-admin-info",
}

function AttentionRow({ item }: { item: AttentionItem }) {
  const needsAction = typeof item.value === "number" && item.value > 0
  return (
    <li>
      <Link
        href={item.href}
        className="group flex items-center gap-3 rounded-md px-3 py-2.5 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden
          className={cn("size-2 shrink-0 rounded-full", needsAction ? severityClasses[item.severity] : "bg-border")}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{item.label}</span>
          <span className="truncate text-xs text-muted-foreground">{item.detail}</span>
        </span>
        {item.value === null ? (
          <Skeleton className="h-5 w-8" />
        ) : item.value === undefined ? (
          <span className="text-xs text-muted-foreground">Unavailable</span>
        ) : typeof item.value === "string" ? (
          <span className="text-xs text-muted-foreground">{item.value}</span>
        ) : (
          <span className={cn("text-base font-semibold tabular-nums", needsAction ? "text-foreground" : "text-muted-foreground")}>
            {formatNumber(item.value)}
          </span>
        )}
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </Link>
    </li>
  )
}

export function NeedsAttention({
  customers,
  marketplace,
  engagement,
  national,
  support,
}: {
  customers: InsightState<"customers">
  marketplace: InsightState<"marketplace">
  engagement: InsightState<"engagement">
  national: InsightState<"national">
  support: InsightState<"support">
}) {
  const items: AttentionItem[] = [
    {
      key: "pending",
      label: "Restaurants awaiting approval",
      detail: "Applications with pending status",
      href: "/admin/restaurants",
      value: itemValue(marketplace, (d) => d.restaurants.pending),
      severity: "warning",
    },
    {
      key: "no-live",
      label: "Restaurants without live offers",
      detail: "Visible restaurants customers can't claim from",
      href: "/admin/restaurants",
      value: itemValue(marketplace, (d) => d.restaurantsWithoutLiveOffers),
      severity: "danger",
    },
    {
      key: "expiring",
      label: "Offers expiring within 7 days",
      detail: "Live offers with an end date",
      href: "/admin/restaurants",
      value: itemValue(marketplace, (d) => d.expiringWithin7Days),
      severity: "warning",
    },
    {
      key: "ending",
      label: "Memberships scheduled to end",
      detail: "Cancelled with remaining access (non-trial)",
      href: "/admin/users",
      value: itemValue(customers, (d) => d.endingMemberships),
      severity: "warning",
    },
    {
      key: "never",
      label: "Inactive, never subscribed",
      detail: "Accounts that have not started a membership",
      href: "/admin/users",
      value: itemValue(customers, (d) => d.segments.inactive_never),
      severity: "info",
    },
    {
      key: "no-claims",
      label: "Offers with no recent claims",
      detail: "Live offers unclaimed in the last 30 days",
      href: "/admin/restaurants",
      value: itemValue(engagement, (d) => d.liveOffersWithoutClaims30Days),
      severity: "info",
    },
    {
      key: "support",
      label: "Open or unassigned conversations",
      detail: "Support inbox",
      href: "/admin/support",
      value: itemValue(support, (d) => (d.configured ? d.open + d.unassigned : "Not configured")),
      severity: "danger",
    },
    {
      key: "national",
      label: "National offers awaiting publication",
      detail: "Draft national offers",
      href: "/admin/national/brands",
      value: itemValue(national, (d) => d.offers.drafts),
      severity: "info",
    },
  ]

  const supportDetail = support.data?.data
  if (supportDetail?.configured) {
    items[6].detail = `${supportDetail.open} open · ${supportDetail.unassigned} unassigned (may overlap)`
  }

  return (
    <section aria-labelledby="attention-title" className="flex flex-col gap-3 rounded-lg border bg-card p-4 text-card-foreground sm:p-5">
      <div className="flex flex-col gap-0.5">
        <h2 id="attention-title" className="text-base font-semibold tracking-tight text-foreground">
          Needs attention
        </h2>
        <p className="text-sm text-muted-foreground">Current operational items. Each links to the module where you can act.</p>
      </div>
      <ul className="grid grid-cols-1 gap-x-4 gap-y-0.5 md:grid-cols-2">
        {items.map((item) => (
          <AttentionRow key={item.key} item={item} />
        ))}
      </ul>
    </section>
  )
}
