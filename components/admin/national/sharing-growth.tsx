"use client"

import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { AlertCircle, Info, Loader2, Share2 } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

type Funnel = { shares: number; visits: number; started: number; verified: number; claims: number }
type Channel = "whatsapp" | "native" | "copy"

interface SharingResponse {
  success: true
  truncated: boolean
  totals: Funnel & { uniqueVisitors: number }
  shareOutcomes: Record<string, number>
  byChannel: (Funnel & { channel: Channel })[]
  topBrands: (Funnel & { id: string; name: string })[]
  topOffers: (Funnel & { id: string; title: string; brandName: string | null })[]
}

const CHANNEL_LABELS: Record<Channel, string> = {
  whatsapp: "WhatsApp",
  native: "Share menu",
  copy: "Copied link",
}

const OUTCOME_LABELS: Record<string, string> = {
  opened: "WhatsApp opened",
  completed: "Shared via menu",
  copied: "Link copied",
  cancelled: "Cancelled",
  failed: "Failed",
}

const numberFormat = new Intl.NumberFormat("en-GB")

function percent(part: number, total: number) {
  if (total <= 0) return "–"
  const value = (part / total) * 100
  return `${value > 0 && value < 10 ? value.toFixed(1) : Math.round(value)}%`
}

async function fetchSharing(params: URLSearchParams): Promise<SharingResponse> {
  const response = await fetch(`/api/admin/national/sharing?${params.toString()}`, { cache: "no-store" })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body?.success) throw new Error(body?.message || "Sharing figures could not be loaded.")
  return body as SharingResponse
}

function Metric({ label, value, detail }: { label: string; value: number; detail?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border bg-white p-4">
      <p className="text-sm font-medium text-gray-500">{label}</p>
      <p className="text-2xl font-semibold tabular-nums text-gray-900">{numberFormat.format(value)}</p>
      {detail && <p className="text-xs text-gray-500">{detail}</p>}
    </div>
  )
}

function FunnelTable({
  caption,
  rows,
}: {
  caption: string
  rows: { key: string; label: string; sublabel?: string | null; funnel: Funnel }[]
}) {
  return (
    <Table>
      <caption className="sr-only">{caption}</caption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Name</TableHead>
          <TableHead scope="col" className="text-right">Shares</TableHead>
          <TableHead scope="col" className="text-right">Visits</TableHead>
          <TableHead scope="col" className="text-right">Sign-ups started</TableHead>
          <TableHead scope="col" className="text-right">Verified</TableHead>
          <TableHead scope="col" className="text-right">Claims</TableHead>
          <TableHead scope="col" className="text-right">Visit to verified</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ key, label, sublabel, funnel }) => (
          <TableRow key={key}>
            <TableCell>
              <span className="font-medium text-gray-900">{label}</span>
              {sublabel && <span className="block text-xs text-gray-500">{sublabel}</span>}
            </TableCell>
            <TableCell className="text-right tabular-nums">{numberFormat.format(funnel.shares)}</TableCell>
            <TableCell className="text-right tabular-nums">{numberFormat.format(funnel.visits)}</TableCell>
            <TableCell className="text-right tabular-nums">{numberFormat.format(funnel.started)}</TableCell>
            <TableCell className="text-right tabular-nums">{numberFormat.format(funnel.verified)}</TableCell>
            <TableCell className="text-right tabular-nums">{numberFormat.format(funnel.claims)}</TableCell>
            <TableCell className="text-right tabular-nums">{percent(funnel.verified, funnel.visits)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export function SharingGrowth({ from, to, brandId }: { from: string; to: string | null; brandId: string | null }) {
  const params = new URLSearchParams({ from })
  if (to) params.set("to", to)
  if (brandId) params.set("brandId", brandId)

  const query = useQuery({
    queryKey: ["admin-national-sharing", from, to, brandId],
    queryFn: () => fetchSharing(params),
    placeholderData: keepPreviousData,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: false,
  })
  const data = query.data
  const totals = data?.totals

  return (
    <section aria-labelledby="sharing-growth-heading" className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Share2 className="h-5 w-5 text-red-700" aria-hidden="true" />
        <h2 id="sharing-growth-heading" className="text-xl font-bold text-gray-900">
          Sharing &amp; organic growth
        </h2>
        {query.isFetching && <Loader2 className="h-4 w-4 animate-spin text-gray-400" aria-label="Updating" />}
      </div>

      <div className="flex items-start gap-2 rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
        <Info className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
        <p className="leading-relaxed">
          Shares are attempts to share; visits are real people opening a shared link (link-preview bots are excluded).
          Sign-ups and claims are credited to the most recent shared link a visitor opened in the previous 30 days, and
          only for visitors who accepted analytics cookies. Each verified account is counted once.
        </p>
      </div>

      {query.isError && (
        <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <span>{query.error instanceof Error ? query.error.message : "Sharing figures could not be loaded."}</span>
        </div>
      )}

      {!data && query.isPending && <div className="h-40 animate-pulse rounded-md bg-gray-100" aria-hidden="true" />}

      {data && totals && (
        <div className={`flex flex-col gap-6 transition-opacity ${query.isPlaceholderData ? "opacity-60" : ""}`}>
          {data.truncated && (
            <p className="text-sm text-amber-700">This range has a very large number of events; shorten it for exact figures.</p>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Metric
              label="Share attempts"
              value={totals.shares}
              detail={`Includes ${numberFormat.format(data.shareOutcomes.opened ?? 0)} WhatsApp opens (sending not confirmed)`}
            />
            <Metric label="Share-menu completions" value={data.shareOutcomes.completed ?? 0} />
            <Metric label="Links copied" value={data.shareOutcomes.copied ?? 0} />
            <Metric
              label="Shared-link visits"
              value={totals.visits}
              detail={`${numberFormat.format(totals.uniqueVisitors)} unique consenting visitors`}
            />
            <Metric label="Sign-ups started" value={totals.started} detail={`${percent(totals.started, totals.visits)} of visits`} />
            <Metric label="Verified sign-ups" value={totals.verified} detail={`${percent(totals.verified, totals.visits)} of visits`} />
            <Metric label="Offer claims" value={totals.claims} detail={`${percent(totals.claims, totals.visits)} of visits`} />
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="shadow-md lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-red-700">By channel</CardTitle>
                <CardDescription>Where shares went and what each channel brought back</CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <FunnelTable
                  caption="Sharing funnel by channel"
                  rows={data.byChannel.map((row) => ({ key: row.channel, label: CHANNEL_LABELS[row.channel], funnel: row }))}
                />
              </CardContent>
            </Card>
            <Card className="shadow-md">
              <CardHeader>
                <CardTitle className="text-red-700">Share outcomes</CardTitle>
                <CardDescription>What happened when someone pressed a share button</CardDescription>
              </CardHeader>
              <CardContent>
                {Object.keys(data.shareOutcomes).length === 0 ? (
                  <p className="py-6 text-center text-sm text-gray-500">No shares in this period.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {Object.entries(data.shareOutcomes)
                      .sort((a, b) => b[1] - a[1])
                      .map(([outcome, count]) => (
                        <li key={outcome} className="flex items-center justify-between text-sm">
                          <span className="text-gray-700">{OUTCOME_LABELS[outcome] ?? outcome}</span>
                          <span className="font-medium tabular-nums text-gray-900">{numberFormat.format(count)}</span>
                        </li>
                      ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card className="shadow-md">
              <CardHeader>
                <CardTitle className="text-red-700">Top shared brands</CardTitle>
                <CardDescription>Ranked by verified sign-ups, then visits</CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                {data.topBrands.length === 0 ? (
                  <p className="py-6 text-center text-sm text-gray-500">No shared activity in this period.</p>
                ) : (
                  <FunnelTable
                    caption="Top shared brands"
                    rows={data.topBrands.map((row) => ({ key: row.id, label: row.name, funnel: row }))}
                  />
                )}
              </CardContent>
            </Card>
            <Card className="shadow-md">
              <CardHeader>
                <CardTitle className="text-red-700">Top shared offers</CardTitle>
                <CardDescription>Sign-ups and claims credited to the offer that was shared</CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                {data.topOffers.length === 0 ? (
                  <p className="py-6 text-center text-sm text-gray-500">No shared activity in this period.</p>
                ) : (
                  <FunnelTable
                    caption="Top shared offers"
                    rows={data.topOffers.map((row) => ({ key: row.id, label: row.title, sublabel: row.brandName, funnel: row }))}
                  />
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </section>
  )
}
