import { MetricTile } from "./metric-tile"
import { SectionPanel } from "./section-panel"
import type { InsightState } from "./use-insight"

export function ExecutiveOverview({
  customers,
  marketplace,
  engagement,
  previousLabel,
}: {
  customers: InsightState<"customers">
  marketplace: InsightState<"marketplace">
  engagement: InsightState<"engagement">
  previousLabel: string
}) {
  const c = customers.error ? undefined : customers.data?.data
  const m = marketplace.error ? undefined : marketplace.data?.data
  const e = engagement.error ? undefined : engagement.data?.data

  return (
    <SectionPanel
      id="overview"
      title="Executive overview"
      description="Membership figures come from local account records and are not Stripe-verified paying subscribers."
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile label="Active memberships (non-trial)" scope="now" value={c?.activeMemberships} loading={customers.isLoading} />
        <MetricTile label="Active trials" scope="now" value={c?.recordedTrials} loading={customers.isLoading} />
        <MetricTile
          label="Memberships scheduled to end"
          scope="now"
          value={c?.endingMemberships}
          loading={customers.isLoading}
          hint="Cancelled, with access until the period ends"
        />
        <MetricTile label="Customer accounts" scope="now" value={c?.customers} loading={customers.isLoading} hint="Excludes deleted accounts" />
        <MetricTile
          label="New registrations"
          scope="period"
          value={c?.registrations.current}
          previous={c?.registrations.previous}
          previousLabel={previousLabel}
          loading={customers.isLoading}
        />
        <MetricTile
          label="Live local offers"
          scope="now"
          value={m?.liveOffers}
          loading={marketplace.isLoading}
          hint={m ? `${m.claimableLiveOffers} claimable now · ${m.liveOffersAtClaimLimit} at claim limit` : undefined}
        />
        <MetricTile
          label="Voucher claims"
          scope="period"
          value={e?.claims.current}
          previous={e?.claims.previous}
          previousLabel={previousLabel}
          loading={engagement.isLoading}
        />
        <MetricTile
          label="Unique voucher claimants"
          scope="period"
          value={e?.uniqueClaimants.current}
          previous={e?.uniqueClaimants.previous}
          previousLabel={previousLabel}
          loading={engagement.isLoading}
        />
      </div>
    </SectionPanel>
  )
}
