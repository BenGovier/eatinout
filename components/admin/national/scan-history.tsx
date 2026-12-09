"use client"

import { useState } from "react"
import useSWR from "swr"
import type { DbDiagnostic } from "@/lib/national/automation/db-diagnostics"
import { DbDiagnosticDetails, readDiagnostic } from "@/components/admin/national/db-diagnostic-details"
import { Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PageHeader } from "@/components/admin/patterns/page-header"

type Run = {
  id: string
  trigger_type: string
  status: string
  started_at: string
  finished_at: string | null
  sources_total: number | null
  sources_done: number | null
  sources_failed: number | null
  error_code: string | null
}

type SourceScan = {
  id: string
  run_id: string | null
  source_id: string
  status: string
  extraction_status: string | null
  http_status: number | null
  error_code: string | null
  candidates_new: number | null
  candidates_changed: number | null
  candidates_duplicate: number | null
  started_at: string
  finished_at: string | null
  source: { id: string; url: string; label: string | null; brand: { id: string; name: string } | null } | null
  visual_summary?: (Partial<VisualSummary> & { linkedPromotions?: LinkedPromotionSummary }) | null
}

type LinkedPromotionSummary = {
  discovered: number
  scanned: number
  unavailable: number
  overBudget: number
  overLimit: number
  skipped: { url: string; reason: string }[]
}

type VisualSummary = {
  considered: number
  read: number
  cached: number
  unavailable: number
  unread: number
  overflow: number
  budgetExhausted: boolean
  screenshot: "not_needed" | "read" | "no_text" | "failed" | "skipped"
  incomplete: boolean
}

const SCREENSHOT_LABEL: Record<VisualSummary["screenshot"], string | null> = {
  not_needed: null,
  read: "Screenshot read",
  no_text: "Screenshot had no offer text",
  failed: "Screenshot failed",
  skipped: "Screenshot skipped",
}

const SKIP_LABEL: Record<string, string> = {
  unavailable: "could not be read",
  over_budget: "over budget",
  over_limit: "over the 10-page limit",
}

function LinkedPromotionFeedback({ summary }: { summary: LinkedPromotionSummary | undefined }) {
  if (!summary) return null
  const skipped = summary.discovered - summary.scanned
  return (
    <div className="flex flex-col gap-1 text-xs">
      <span className="tabular-nums">
        {`Linked promotion pages: ${summary.scanned} of ${summary.discovered} scanned`}
      </span>
      {skipped > 0 ? (
        <>
          <Badge variant="outline" className="w-fit">
            {`${skipped} need review`}
          </Badge>
          <ul className="flex flex-col gap-0.5 text-muted-foreground">
            {summary.skipped.map((page) => (
              <li key={page.url} className="break-all">
                <a href={page.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                  {page.url.replace(/^https?:\/\//, "")}
                </a>
                {` ${SKIP_LABEL[page.reason] ?? "not read"}`}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  )
}

function ImageFeedback({ summary: recorded }: { summary: Partial<VisualSummary> | null | undefined }) {
  if (!recorded || typeof recorded.considered !== "number") return <span className="text-muted-foreground">Not recorded</span>
  const summary = recorded as VisualSummary
  const notes = [
    summary.unavailable ? `${summary.unavailable} could not be downloaded` : null,
    summary.unread ? `${summary.unread} not read` : null,
    summary.overflow ? `${summary.overflow} over the limit` : null,
    summary.budgetExhausted ? "AI budget used up" : null,
    SCREENSHOT_LABEL[summary.screenshot],
  ].filter(Boolean)
  return (
    <div className="flex flex-col gap-1 text-xs">
      <span className="tabular-nums">
        {summary.considered === 0
          ? "No promotional images"
          : `${summary.read + summary.cached} of ${summary.considered} read${summary.cached ? ` (${summary.cached} cached)` : ""}`}
      </span>
      {notes.length ? <span className="text-muted-foreground">{notes.join(" · ")}</span> : null}
      {summary.incomplete ? (
        <Badge variant="outline" className="w-fit">
          Incomplete
        </Badge>
      ) : null}
    </div>
  )
}

type HistoryResponse = { runs: Run[]; scans: SourceScan[] }

const fetcher = async (url: string): Promise<HistoryResponse> => {
  const res = await fetch(url, { credentials: "include", cache: "no-store" })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.success === false) {
    throw Object.assign(new Error(body.message ?? "Failed to load scan history"), { diagnostic: readDiagnostic(body) })
  }
  return body as HistoryResponse
}

const FAILED = new Set(["failed", "error", "blocked"])
const SUCCEEDED = new Set(["succeeded", "completed", "unchanged", "skipped"])

function StatusBadge({ status }: { status: string }) {
  const variant = FAILED.has(status) ? "destructive" : SUCCEEDED.has(status) ? "secondary" : "outline"
  return <Badge variant={variant}>{status.replaceAll("_", " ")}</Badge>
}

function formatTime(value: string | null) {
  if (!value) return "Running"
  return new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
}

function duration(start: string, end: string | null) {
  if (!end) return null
  const seconds = Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 1000))
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

function sourceName(scan: SourceScan) {
  if (!scan.source) return "Removed source"
  const host = (() => {
    try {
      return new URL(scan.source.url).hostname
    } catch {
      return scan.source.url
    }
  })()
  return `${scan.source.brand?.name ?? "Unknown brand"} · ${scan.source.label ?? host}`
}

export function ScanHistory() {
  const [sourceId, setSourceId] = useState("all")
  const url = sourceId === "all" ? "/api/admin/national/automation/scans" : `/api/admin/national/automation/scans?source_id=${sourceId}`
  const { data, error, isLoading } = useSWR<HistoryResponse>(url, fetcher, { refreshInterval: 15000 })
  // Keep the filter options stable while a single source is selected.
  const { data: all } = useSWR<HistoryResponse>("/api/admin/national/automation/scans", fetcher)

  const sources = new Map<string, string>()
  for (const scan of all?.scans ?? []) sources.set(scan.source_id, sourceName(scan))

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Scan History"
        description="Every scan run and each source it checked, with the outcome, provider failures and candidates found."
        actions={
          <Select value={sourceId} onValueChange={setSourceId}>
            <SelectTrigger className="w-64" aria-label="Filter by source">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sources</SelectItem>
              {[...sources.entries()].map(([id, name]) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Loading scan history
        </div>
      ) : error ? (
        <p className="text-sm text-destructive" role="alert">
          {(error as Error).message}
          <DbDiagnosticDetails diagnostic={(error as { diagnostic?: DbDiagnostic }).diagnostic} />
        </p>
      ) : (
        <>
          {sourceId === "all" ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Runs</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {(data?.runs ?? []).length === 0 ? (
                  <p className="px-6 pb-6 text-sm text-muted-foreground">No scan runs yet.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Started</TableHead>
                        <TableHead>Trigger</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Sources</TableHead>
                        <TableHead className="text-right">Failed</TableHead>
                        <TableHead>Duration</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data?.runs.map((run) => (
                        <TableRow key={run.id}>
                          <TableCell>{formatTime(run.started_at)}</TableCell>
                          <TableCell className="capitalize">{run.trigger_type}</TableCell>
                          <TableCell>
                            <div className="flex flex-col gap-1">
                              <StatusBadge status={run.status} />
                              {run.error_code ? <span className="text-xs text-muted-foreground">{run.error_code}</span> : null}
                            </div>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {run.sources_done ?? 0} / {run.sources_total ?? 0}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{run.sources_failed ?? 0}</TableCell>
                          <TableCell className="text-muted-foreground">{duration(run.started_at, run.finished_at) ?? "Running"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Source scans</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {(data?.scans ?? []).length === 0 ? (
                <p className="px-6 pb-6 text-sm text-muted-foreground">No source scans yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Started</TableHead>
                      <TableHead>Source</TableHead>
                      <TableHead>Scan</TableHead>
                      <TableHead>Extraction</TableHead>
                      <TableHead>Images and linked pages</TableHead>
                      <TableHead className="text-right">New</TableHead>
                      <TableHead className="text-right">Changed</TableHead>
                      <TableHead className="text-right">Duplicates</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data?.scans.map((scan) => (
                      <TableRow key={scan.id}>
                        <TableCell className="whitespace-nowrap">{formatTime(scan.started_at)}</TableCell>
                        <TableCell className="max-w-64 truncate">{sourceName(scan)}</TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-1">
                            <StatusBadge status={scan.status} />
                            {scan.error_code ? (
                              <span className="text-xs text-muted-foreground">
                                {scan.error_code}
                                {scan.http_status ? ` (HTTP ${scan.http_status})` : ""}
                              </span>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell>{scan.extraction_status ? <StatusBadge status={scan.extraction_status} /> : <span className="text-muted-foreground">Not run</span>}</TableCell>
                        <TableCell className="min-w-44">
                          <div className="flex flex-col gap-2">
                            <ImageFeedback summary={scan.visual_summary} />
                            <LinkedPromotionFeedback summary={scan.visual_summary?.linkedPromotions} />
                          </div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{scan.candidates_new ?? 0}</TableCell>
                        <TableCell className="text-right tabular-nums">{scan.candidates_changed ?? 0}</TableCell>
                        <TableCell className="text-right tabular-nums">{scan.candidates_duplicate ?? 0}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
