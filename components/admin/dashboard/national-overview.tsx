import { Skeleton } from "@/components/ui/skeleton"
import { MetricTile } from "./metric-tile"
import { Panel, RankedList, SectionError, SectionPanel } from "./section-panel"
import type { InsightState } from "./use-insight"

export function NationalOverview({ state, previousLabel }: { state: InsightState<"national">; previousLabel: string }) {
  const data = state.error ? undefined : state.data?.data
  const loading = state.isLoading
  const stats = data?.claimStats ?? undefined
  const statsUnavailable = Boolean(data) && data?.claimStats === null

  return (
    <SectionPanel
      id="national"
      title="National offers"
      description="National claims are recorded voucher claims, not outbound clicks."
      href="/admin/national/performance"
      hrefLabel="National performance"
    >
      {state.error ? (
        <SectionError message={state.error.message} onRetry={() => state.mutate()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <MetricTile label="Active brands" scope="now" value={data?.brands.active} loading={loading} hint={data ? `${data.brands.total} brands in total` : undefined} />
            <MetricTile label="Live national offers" scope="now" value={data?.offers.liveNow} loading={loading} hint="Published and within dates" />
            <MetricTile label="Awaiting publication" scope="now" value={data?.offers.drafts} loading={loading} hint={data ? `${data.offers.publishedScheduled} scheduled · ${data.offers.paused} paused` : undefined} />
            <MetricTile label="National claims" scope="period" value={stats?.claims.current} previous={stats?.claims.previous} previousLabel={previousLabel} loading={loading} hint={statsUnavailable ? "Claim statistics unavailable" : undefined} />
            <MetricTile label="Unique national claimants" scope="period" value={stats?.uniqueClaimants.current} previous={stats?.uniqueClaimants.previous} previousLabel={previousLabel} loading={loading} hint={statsUnavailable ? "Claim statistics unavailable" : undefined} />
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Panel title="Top brands" description="By claims in the selected period">
              {stats ? (
                <RankedList items={stats.topBrands} emptyText="No national claims in this period." hrefFor={(id) => `/admin/national/brands/${id}`} />
              ) : statsUnavailable ? (
                <p className="py-2 text-sm text-muted-foreground">Unavailable</p>
              ) : (
                <Skeleton className="h-32 w-full" />
              )}
            </Panel>
            <Panel title="Top national offers" description="By claims in the selected period">
              {stats ? (
                <RankedList items={stats.topOffers} emptyText="No national claims in this period." />
              ) : statsUnavailable ? (
                <p className="py-2 text-sm text-muted-foreground">Unavailable</p>
              ) : (
                <Skeleton className="h-32 w-full" />
              )}
            </Panel>
          </div>
        </>
      )}
    </SectionPanel>
  )
}
