"use client"

import { useState } from "react"
import { PageHeader } from "@/components/admin/patterns/page-header"
import { CustomerEngagement } from "./customer-engagement"
import { CustomerGrowth } from "./customer-growth"
import { ExecutiveOverview } from "./executive-overview"
import { formatRange } from "./format"
import { MarketplaceHealth } from "./marketplace-health"
import { NationalOverview } from "./national-overview"
import { NeedsAttention } from "./needs-attention"
import { RangeSelector, selectionToQuery, type RangeSelection } from "./range-selector"
import { useInsight } from "./use-insight"

export function DashboardView() {
  const [selection, setSelection] = useState<RangeSelection>({ range: "30" })
  const query = selectionToQuery(selection)

  const customers = useInsight("customers", query)
  const marketplace = useInsight("marketplace", query)
  const engagement = useInsight("engagement", query)
  const national = useInsight("national", query)
  const support = useInsight("support", "")

  const period = (customers.data ?? engagement.data ?? marketplace.data ?? national.data)?.period
  const previousLabel = period ? `prev. ${period.days} ${period.days === 1 ? "day" : "days"}` : "previous period"

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        className="pb-0"
        title="Dashboard"
        description={
          period ? (
            <>
              {formatRange(period.startDate, period.endDate)}
              {period.includesToday ? " (today so far)" : ""} · compared with{" "}
              {formatRange(period.previousStartDate, period.previousEndDate)} · UK time
            </>
          ) : (
            "Business performance across customers, restaurants and offers."
          )
        }
        actions={<RangeSelector value={selection} onChange={setSelection} />}
      />

      <ExecutiveOverview customers={customers} marketplace={marketplace} engagement={engagement} previousLabel={previousLabel} />
      <NeedsAttention customers={customers} marketplace={marketplace} engagement={engagement} national={national} support={support} />
      <CustomerGrowth state={customers} previousLabel={previousLabel} />
      <MarketplaceHealth state={marketplace} />
      <CustomerEngagement state={engagement} previousLabel={previousLabel} />
      <NationalOverview state={national} previousLabel={previousLabel} />
    </div>
  )
}
