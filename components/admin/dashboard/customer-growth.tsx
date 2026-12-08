"use client"

import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts"
import { Skeleton } from "@/components/ui/skeleton"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import type { CustomerSegment } from "@/lib/admin-insights/types"
import { formatDay, formatNumber, formatPercent } from "./format"
import { DeltaBadge } from "./metric-tile"
import { Panel, SectionError, SectionPanel } from "./section-panel"
import type { InsightState } from "./use-insight"

const chartConfig = {
  subscription: { label: "Subscription sign-up", color: "hsl(var(--primary))" },
  free: { label: "Free sign-up", color: "hsl(var(--admin-info))" },
  unspecified: { label: "Not recorded", color: "hsl(var(--muted-foreground) / 0.45)" },
  previousTotal: { label: "Previous period (total)", color: "hsl(var(--muted-foreground))" },
} satisfies ChartConfig

const segmentRows: Array<{ key: CustomerSegment; label: string; tone: string }> = [
  { key: "active", label: "Active membership", tone: "bg-admin-success" },
  { key: "trial", label: "On trial", tone: "bg-admin-info" },
  { key: "trial_ending", label: "Trial, cancelled with access", tone: "bg-admin-info/60" },
  { key: "ending", label: "Membership scheduled to end", tone: "bg-admin-warning" },
  { key: "cancelled", label: "Cancelled", tone: "bg-admin-danger" },
  { key: "inactive_previous", label: "Inactive, previously subscribed", tone: "bg-muted-foreground" },
  { key: "inactive_never", label: "Inactive, never subscribed", tone: "bg-muted-foreground/50" },
  { key: "other", label: "Unclassified status", tone: "bg-border" },
]

export function CustomerGrowth({ state, previousLabel }: { state: InsightState<"customers">; previousLabel: string }) {
  const data = state.error ? undefined : state.data?.data

  return (
    <SectionPanel id="customers" title="Customer growth" href="/admin/users" hrefLabel="Customers">
      {state.error ? <SectionError message={state.error.message} onRetry={() => state.mutate()} /> : null}
      {!state.error ? (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <Panel
            className="lg:col-span-2"
            title="Daily registrations"
            description="Account sign-ups by registration flow. A subscription sign-up is not a confirmed paid conversion."
            action={
              data ? (
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-xl font-semibold tabular-nums text-foreground">{formatNumber(data.registrations.current)}</span>
                  <DeltaBadge current={data.registrations.current} previous={data.registrations.previous} />
                </div>
              ) : null
            }
          >
            {data ? (
              <>
                <ChartContainer config={chartConfig} className="aspect-auto h-60 w-full">
                  <ComposedChart data={data.registrationSeries} margin={{ left: -20, right: 4, top: 4 }}>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} tickFormatter={formatDay} />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
                    <ChartTooltip
                      content={<ChartTooltipContent labelFormatter={(value) => formatDay(String(value))} indicator="dot" />}
                    />
                    <Bar dataKey="subscription" stackId="registrations" fill="var(--color-subscription)" />
                    <Bar dataKey="free" stackId="registrations" fill="var(--color-free)" />
                    <Bar dataKey="unspecified" stackId="registrations" fill="var(--color-unspecified)" radius={[2, 2, 0, 0]} />
                    <Line
                      dataKey="previousTotal"
                      type="monotone"
                      stroke="var(--color-previousTotal)"
                      strokeDasharray="4 4"
                      strokeWidth={1.5}
                      dot={false}
                    />
                    <ChartLegend content={<ChartLegendContent />} />
                  </ComposedChart>
                </ChartContainer>
                <dl className="grid grid-cols-3 gap-3 border-t pt-3 text-sm">
                  {(["subscription", "free", "unspecified"] as const).map((channel) => (
                    <div key={channel} className="flex flex-col gap-0.5">
                      <dt className="text-xs text-muted-foreground">{chartConfig[channel].label}</dt>
                      <dd className="font-semibold tabular-nums text-foreground">
                        {formatNumber(data.registrationsByChannel[channel].current)}
                        <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                          {formatNumber(data.registrationsByChannel[channel].previous)} {previousLabel}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </>
            ) : (
              <Skeleton className="h-60 w-full" />
            )}
          </Panel>

          <Panel title="Customer status" description="Current local status of non-deleted accounts.">
            {data ? (
              <>
                <ul className="flex flex-col gap-2.5">
                  {segmentRows
                    .filter((row) => row.key !== "other" || data.segments.other > 0)
                    .map((row) => {
                      const count = data.segments[row.key]
                      const share = data.customers ? (count / data.customers) * 100 : 0
                      return (
                        <li key={row.key} className="flex flex-col gap-1">
                          <div className="flex items-baseline justify-between gap-2 text-sm">
                            <span className="truncate text-foreground">{row.label}</span>
                            <span className="shrink-0 tabular-nums">
                              <span className="font-semibold text-foreground">{formatNumber(count)}</span>
                              <span className="ml-1.5 text-xs text-muted-foreground">{formatPercent(share)}</span>
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                            <div className={`h-full rounded-full ${row.tone}`} style={{ width: `${share}%` }} />
                          </div>
                        </li>
                      )
                    })}
                </ul>
                <dl className="flex flex-col gap-2 border-t pt-3 text-sm">
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">Original free registrations</dt>
                    <dd className="tabular-nums">
                      <span className="font-semibold text-foreground">{formatNumber(data.originalFreeRegistrations)}</span>
                      <span className="ml-1.5 text-xs text-muted-foreground">{formatNumber(data.originalFreeTrials)} now trialling</span>
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">Free accounts without membership</dt>
                    <dd className="font-semibold tabular-nums text-foreground">{formatNumber(data.freeWithoutMembership)}</dd>
                  </div>
                </dl>
              </>
            ) : (
              <div className="flex flex-col gap-3">
                {Array.from({ length: 7 }, (_, index) => (
                  <Skeleton key={index} className="h-6 w-full" />
                ))}
              </div>
            )}
          </Panel>
        </div>
      ) : null}
    </SectionPanel>
  )
}
