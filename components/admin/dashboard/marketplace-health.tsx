import Link from "next/link"
import { Info } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import type { OfferSummary } from "@/lib/admin-insights/types"
import { formatInstant, formatNumber } from "./format"
import { MetricTile } from "./metric-tile"
import { Panel, SectionError, SectionPanel } from "./section-panel"
import type { InsightState } from "./use-insight"

function OfferList({ offers, emptyText, mode }: { offers: OfferSummary[]; emptyText: string; mode: "created" | "expiry" }) {
  if (offers.length === 0) return <p className="py-2 text-sm text-muted-foreground">{emptyText}</p>
  return (
    <ul className="flex flex-col divide-y">
      {offers.map((offer) => (
        <li key={offer.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-medium text-foreground">{offer.title ?? "Untitled offer"}</span>
            {offer.restaurantId ? (
              <Link href={`/admin/restaurants/${offer.restaurantId}`} className="truncate text-xs text-muted-foreground hover:underline">
                {offer.restaurantName ?? "Unnamed restaurant"}
              </Link>
            ) : null}
          </div>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {mode === "created"
              ? `Added ${formatInstant(offer.createdAt)}`
              : `Ends ${formatInstant(offer.expiryDate)}`}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function MarketplaceHealth({ state }: { state: InsightState<"marketplace"> }) {
  const data = state.error ? undefined : state.data?.data
  const loading = state.isLoading

  if (state.error) {
    return (
      <SectionPanel id="marketplace" title="Marketplace health" href="/admin/restaurants" hrefLabel="Restaurants">
        <SectionError message={state.error.message} onRetry={() => state.mutate()} />
      </SectionPanel>
    )
  }

  const age = data?.offerAge
  const ageTotal = age ? age.upTo30Days + age.days31To90 + age.over90Days + age.unknown : 0
  const ageRows = age
    ? [
        { label: "0–30 days", value: age.upTo30Days, tone: "bg-admin-success" },
        { label: "31–90 days", value: age.days31To90, tone: "bg-admin-info" },
        { label: "Over 90 days", value: age.over90Days, tone: "bg-muted-foreground/60" },
        ...(age.unknown ? [{ label: "No creation date", value: age.unknown, tone: "bg-border" }] : []),
      ]
    : []

  return (
    <SectionPanel
      id="marketplace"
      title="Marketplace health"
      description="Current state. Live offers use the public visibility rules: approved, visible restaurant; active, started and not expired."
      href="/admin/restaurants"
      hrefLabel="Restaurants"
    >
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <MetricTile label="Approved and visible" scope="now" value={data?.restaurants.visible} loading={loading} hint={data ? `${data.restaurants.approvedHidden} approved but hidden` : undefined} />
        <MetricTile label="With live offers" scope="now" value={data?.restaurantsWithLiveOffers} loading={loading} />
        <MetricTile label="Without live offers" scope="now" value={data?.restaurantsWithoutLiveOffers} loading={loading} />
        <MetricTile label="Pending applications" scope="now" value={data?.restaurants.pending} loading={loading} hint={data ? `${data.restaurants.rejected} rejected` : undefined} />
        <MetricTile label="Live offers" scope="now" value={data?.liveOffers} loading={loading} hint={data ? `${data.liveOffersAtClaimLimit} at claim limit` : undefined} />
        <MetricTile label="Expiring within 7 days" scope="now" value={data?.expiringWithin7Days} loading={loading} />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <Panel title="Live offer age" description="Time since each live offer was created.">
          {data && age ? (
            <>
              <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                {ageRows.map((row) => (
                  <div key={row.label} className={row.tone} style={{ width: `${ageTotal ? (row.value / ageTotal) * 100 : 0}%` }} />
                ))}
              </div>
              <ul className="flex flex-col gap-2">
                {ageRows.map((row) => (
                  <li key={row.label} className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex items-center gap-2 text-foreground">
                      <span aria-hidden className={`size-2 rounded-full ${row.tone}`} />
                      {row.label}
                    </span>
                    <span className="font-semibold tabular-nums text-foreground">{formatNumber(row.value)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <Skeleton className="h-24 w-full" />
          )}
        </Panel>

        <Panel title="Recently created live offers">
          {data ? <OfferList offers={data.recentLiveOffers} mode="created" emptyText="No live offers yet." /> : <Skeleton className="h-32 w-full" />}
        </Panel>

        <Panel
          title="Restaurants without live offers"
          description={data && data.restaurantsWithoutLiveOffers > data.restaurantsWithoutLiveOffersSample.length ? `Showing ${data.restaurantsWithoutLiveOffersSample.length} of ${data.restaurantsWithoutLiveOffers}` : undefined}
        >
          {data ? (
            data.restaurantsWithoutLiveOffersSample.length ? (
              <ul className="flex flex-col divide-y">
                {data.restaurantsWithoutLiveOffersSample.map((restaurant) => (
                  <li key={restaurant.id} className="py-2 first:pt-0 last:pb-0">
                    <Link href={`/admin/restaurants/${restaurant.id}`} className="truncate text-sm font-medium text-foreground hover:underline">
                      {restaurant.name ?? "Unnamed restaurant"}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-2 text-sm text-muted-foreground">Every visible restaurant has a live offer.</p>
            )
          ) : (
            <Skeleton className="h-32 w-full" />
          )}
        </Panel>
      </div>

      {data && data.expiringSoon.length > 0 ? (
        <Panel title="Expiring soonest">
          <OfferList offers={data.expiringSoon} mode="expiry" emptyText="" />
        </Panel>
      ) : null}

      {data && data.dataNotes.activeWithoutExpiryOrOngoing > 0 ? (
        <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {formatNumber(data.dataNotes.activeWithoutExpiryOrOngoing)} active offers have no expiry date and are not marked
          ongoing, so they are not counted as live.
        </p>
      ) : null}
    </SectionPanel>
  )
}
