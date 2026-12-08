"use client"

import { Area, AreaChart, CartesianGrid, Line, XAxis, YAxis } from "recharts"
import { Skeleton } from "@/components/ui/skeleton"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { formatDay } from "./format"
import { MetricTile } from "./metric-tile"
import { Panel, RankedList, SectionError, SectionPanel } from "./section-panel"
import type { InsightState } from "./use-insight"

const chartConfig = {
  claims: { label: "Voucher claims", color: "hsl(var(--primary))" },
  previousClaims: { label: "Previous period", color: "hsl(var(--muted-foreground))" },
} satisfies ChartConfig

export function CustomerEngagement({ state, previousLabel }: { state: InsightState<"engagement">; previousLabel: string }) {
  const data = state.error ? undefined : state.data?.data
  const loading = state.isLoading

  return (
    <SectionPanel
      id="engagement"
      title="Customer engagement"
      description="A claim is a voucher added to a customer's wallet. Code reveals are not confirmed restaurant visits or transactions."
    >
      {state.error ? (
        <SectionError message={state.error.message} onRetry={() => state.mutate()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <MetricTile label="Voucher claims" scope="period" value={data?.claims.current} previous={data?.claims.previous} previousLabel={previousLabel} loading={loading} className="col-span-2 md:col-span-1" />
            <MetricTile label="Unique claimants" scope="period" value={data?.uniqueClaimants.current} previous={data?.uniqueClaimants.previous} previousLabel={previousLabel} loading={loading} className="col-span-2 md:col-span-1" />
            <MetricTile label="Live offers unclaimed (30 days)" scope="now" value={data?.liveOffersWithoutClaims30Days} loading={loading} hint={data ? `of ${data.liveOffers} live offers` : undefined} />
            <MetricTile label="Live offers never claimed" scope="lifetime" value={data?.liveOffersNeverClaimed} loading={loading} />
            <MetricTile label="Voucher entries" scope="lifetime" value={data?.lifetimeEntries} loading={loading} hint={data ? `${data.lifetimeUniqueClaimants} unique claimants` : undefined} />
            <MetricTile label="Codes revealed" scope="lifetime" value={data?.lifetimeCodesRevealed} loading={loading} hint="Code shown in wallet, not a confirmed visit" />
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <Panel className="lg:col-span-3 xl:col-span-1" title="Claim trend" description="Daily claims against the previous period (dashed).">
              {data ? (
                <ChartContainer config={chartConfig} className="aspect-auto h-56 w-full">
                  <AreaChart data={data.claimSeries} margin={{ left: -20, right: 4, top: 4 }}>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} tickFormatter={formatDay} />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
                    <ChartTooltip content={<ChartTooltipContent labelFormatter={(value) => formatDay(String(value))} indicator="dot" />} />
                    <Area dataKey="claims" type="monotone" stroke="var(--color-claims)" fill="var(--color-claims)" fillOpacity={0.12} strokeWidth={2} />
                    <Line dataKey="previousClaims" type="monotone" stroke="var(--color-previousClaims)" strokeDasharray="4 4" strokeWidth={1.5} dot={false} />
                    <ChartLegend content={<ChartLegendContent />} />
                  </AreaChart>
                </ChartContainer>
              ) : (
                <Skeleton className="h-56 w-full" />
              )}
            </Panel>
            <Panel title="Most claimed offers" description="In the selected period">
              {data ? (
                <RankedList items={data.topOffers} emptyText="No voucher claims in this period." />
              ) : (
                <Skeleton className="h-40 w-full" />
              )}
            </Panel>
            <Panel title="Most claimed restaurants" description="In the selected period">
              {data ? (
                <RankedList items={data.topRestaurants} emptyText="No voucher claims in this period." hrefFor={(id) => `/admin/restaurants/${id}`} />
              ) : (
                <Skeleton className="h-40 w-full" />
              )}
            </Panel>
          </div>
        </>
      )}
    </SectionPanel>
  )
}
