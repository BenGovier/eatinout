"use client"

import { useState } from "react"
import Link from "next/link"
import useSWR from "swr"
import { AlertCircle, CheckCircle2, CircleSlash, Loader2, Plus, ScanSearch, Store } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PageHeader } from "@/components/admin/patterns/page-header"
import type { DbDiagnostic } from "@/lib/national/automation/db-diagnostics"
import { DbDiagnosticDetails, readDiagnostic } from "@/components/admin/national/db-diagnostic-details"

type Overview = {
  /** null means the count could not be loaded; never shown as zero. */
  pendingCandidates: number | null
  metrics?: {
    windowDays: number
    restaurantsMonitored: number
    liveOffers: number | null
    liveAutomatedOffers: number | null
    offersDiscovered: number | null
    offersPublished: number | null
    offersUpdated: number | null
    requiringAttention: number | null
    lastSuccessfulScanAt: string | null
  }
  unavailable?: { metric: string; reference: string }[]
  sources: { total: number; scannable: number; failing: number }
  lastRun: { id: string; trigger_type: string; status: string; started_at: string; finished_at: string | null } | null
  spend: { spentPence: number; heldPence: number } | null
  readiness: { masterSwitch: boolean; firecrawlConfigured: boolean; openaiConfigured: boolean }
}
type ScanRow = {
  id: string
  run_id: string
  status: string
  extraction_status: string | null
  error_code: string | null
  candidates_new: number
  candidates_changed: number
  candidates_duplicate: number
  started_at: string
  source: { id: string; url: string; label: string | null; brand: { id: string; name: string } | null } | null
}
type ScanNowResponse = {
  status: string
  message: string
  summary: { outcome: "succeeded" | "partial" | "failed" } | null
  sources: { billing_unconfirmed: boolean }[]
}

class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly diagnostic?: DbDiagnostic) {
    super(message)
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", cache: "no-store", ...init })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.success === false) throw new ApiError(body.message ?? "Request failed", res.status, readDiagnostic(body))
  return body as T
}
const fetcher = <T,>(url: string) => request<T>(url)

const pounds = (pence: number) => `£${(pence / 100).toFixed(2)}`
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })

const SCAN_STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  changed: "default",
  unchanged: "secondary",
  failed: "destructive",
  skipped: "outline",
}

function ReadinessItem({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      {ok ? (
        <CheckCircle2 className="size-4 text-primary" aria-hidden="true" />
      ) : (
        <CircleSlash className="size-4 text-muted-foreground" aria-hidden="true" />
      )}
      <span className={ok ? "text-foreground" : "text-muted-foreground"}>{label}</span>
      <span className="sr-only">{ok ? "ready" : "not ready"}</span>
    </li>
  )
}

const UNAVAILABLE = "Unavailable"
const figure = (value: number | null | undefined) => (value == null ? UNAVAILABLE : String(value))
const isUnavailable = (o: Overview, metric: string) => Boolean(o.unavailable?.some((u) => u.metric === metric))

function Stat({ label, value, href }: { label: string; value: string; href?: string }) {
  const body = (
    <CardContent className="flex flex-col gap-1 p-5">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold tabular-nums text-foreground">{value}</span>
    </CardContent>
  )
  return <Card>{href ? <Link href={href} className="block rounded-lg hover:bg-muted/40">{body}</Link> : body}</Card>
}

export function OfferDiscovery() {
  const overview = useSWR<{ overview: Overview }>("/api/admin/national/automation/overview", fetcher)
  const history = useSWR<{ scans: ScanRow[] }>("/api/admin/national/automation/scans", fetcher)
  const [scanning, setScanning] = useState(false)
  const [notice, setNotice] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null)

  const o = overview.data?.overview
  const ready = Boolean(o?.readiness.masterSwitch && o.readiness.firecrawlConfigured && o.readiness.openaiConfigured)

  async function scanNow() {
    setScanning(true)
    setNotice(null)
    try {
      const result = await request<ScanNowResponse>("/api/admin/national/automation/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh: true }),
      })
      const unconfirmed = result.sources.some((s) => s.billing_unconfirmed)
      const outcome = result.summary?.outcome
      setNotice({
        tone: outcome === "failed" ? "error" : outcome === "partial" ? "warn" : "ok",
        text: unconfirmed ? `${result.message}. Some provider charges could not be confirmed and stay reserved.` : result.message,
      })
    } catch (err) {
      setNotice({ tone: "error", text: (err as ApiError).message })
    } finally {
      setScanning(false)
      overview.mutate()
      history.mutate()
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="National offers"
        description="EatinOut checks each restaurant's offer page, publishes verified offers automatically and only asks you about exceptions."
      />

      <nav aria-label="National offer actions" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Button asChild variant="outline" size="lg" className="h-auto justify-start py-4">
          <Link href="/admin/national/brands">
            <Plus className="size-5" aria-hidden="true" />
            Add restaurant
          </Link>
        </Button>
        <Button size="lg" className="h-auto justify-start py-4" onClick={scanNow} disabled={scanning || !ready}>
          {scanning ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <ScanSearch className="size-5" aria-hidden="true" />}
          {scanning ? "Scanning for offers" : "Scan for offers"}
        </Button>
        <Button asChild variant="outline" size="lg" className="h-auto justify-start py-4">
          <Link href="/admin/national/brands">
            <Store className="size-5" aria-hidden="true" />
            View live offers
          </Link>
        </Button>
        <Button asChild variant="outline" size="lg" className="h-auto justify-start py-4">
          <Link href="/admin/national/approvals">
            <AlertCircle className="size-5" aria-hidden="true" />
            Review exceptions
            {o && o.pendingCandidates != null && o.pendingCandidates > 0 ? (
              <Badge variant="destructive" className="ml-auto tabular-nums">
                {o.pendingCandidates}
              </Badge>
            ) : null}
          </Link>
        </Button>
      </nav>
      {o && !ready ? (
        <p className="text-sm text-muted-foreground">
          Scanning is unavailable until automation is switched on and the Firecrawl and OpenAI keys are set. See Readiness below.
        </p>
      ) : null}

      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={
            notice.tone === "error"
              ? "flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
              : notice.tone === "warn"
                ? "flex items-start gap-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground"
                : "flex items-start gap-2 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm text-foreground"
          }
        >
          {notice.tone !== "ok" ? <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
          {notice.text}
        </div>
      ) : null}

      {overview.error ? (
        <div role="alert" className="flex flex-col text-sm text-destructive">
          <p>{(overview.error as ApiError).message}</p>
          <DbDiagnosticDetails diagnostic={(overview.error as ApiError).diagnostic} />
        </div>
      ) : !o ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Loading overview
        </div>
      ) : (
        <>
        <section aria-labelledby="national-metrics" className="flex flex-col gap-3">
          <h2 id="national-metrics" className="text-sm font-medium text-muted-foreground">
            At a glance{o.metrics ? ` (activity over the last ${o.metrics.windowDays} days)` : ""}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Restaurants monitored" value={String(o.metrics?.restaurantsMonitored ?? o.sources.scannable)} href="/admin/national/sources" />
            <Stat
              label="Live national offers"
              value={
                o.metrics?.liveOffers == null
                  ? UNAVAILABLE
                  : o.metrics.liveAutomatedOffers == null
                    ? String(o.metrics.liveOffers)
                    : `${o.metrics.liveOffers} (${o.metrics.liveAutomatedOffers} automatic)`
              }
              href="/admin/national/brands"
            />
            <Stat label="Require attention" value={figure(o.metrics?.requiringAttention ?? o.pendingCandidates)} href="/admin/national/approvals" />
            <Stat
              label="Last successful scan"
              value={
                isUnavailable(o, "lastSuccessfulScanAt")
                  ? UNAVAILABLE
                  : o.metrics?.lastSuccessfulScanAt
                    ? when(o.metrics.lastSuccessfulScanAt)
                    : "Never"
              }
              href="/admin/national/scans"
            />
            <Stat label="Offers discovered" value={figure(o.metrics?.offersDiscovered)} />
            <Stat label="Published automatically" value={figure(o.metrics?.offersPublished)} />
            <Stat label="Updated automatically" value={figure(o.metrics?.offersUpdated)} />
            <Stat label="Spent this month" value={o.spend ? pounds(o.spend.spentPence) : UNAVAILABLE} />
          </div>
          {o.unavailable && o.unavailable.length > 0 ? (
            <p className="text-sm text-muted-foreground" role="status">
              Some figures could not be loaded and show as {UNAVAILABLE}. Scanning is not affected. Reference:{" "}
              <span className="font-mono">{o.unavailable.map((u) => u.reference).join(", ")}</span>
            </p>
          ) : null}
        </section>
        <div className="grid gap-4 lg:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Readiness</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-1.5">
                <ReadinessItem ok={o.readiness.masterSwitch} label="Automation switched on" />
                <ReadinessItem ok={o.readiness.firecrawlConfigured} label="Firecrawl key set" />
                <ReadinessItem ok={o.readiness.openaiConfigured} label="OpenAI key set" />
              </ul>
              {o.spend && o.spend.heldPence > 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">{pounds(o.spend.heldPence)} reserved for unconfirmed charges</p>
              ) : null}
            </CardContent>
          </Card>
        </div>
        </>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent scans</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {history.error ? (
            <div className="flex flex-col p-6 text-sm text-destructive" role="alert">
              <p>{(history.error as ApiError).message}</p>
              <DbDiagnosticDetails diagnostic={(history.error as ApiError).diagnostic} />
            </div>
          ) : !history.data ? (
            <p className="p-6 text-sm text-muted-foreground">Loading scans</p>
          ) : history.data.scans.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">No scans yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Source</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>Candidates</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.data.scans.map((scan) => (
                  <TableRow key={scan.id}>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-medium">{scan.source?.brand?.name ?? "Unknown brand"}</span>
                        <span className="max-w-xs truncate text-sm text-muted-foreground">
                          {scan.source?.label ?? scan.source?.url ?? scan.id}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <Badge variant={SCAN_STATUS_VARIANT[scan.status] ?? "outline"}>{scan.status}</Badge>
                        {scan.error_code ? <span className="text-sm text-muted-foreground">{scan.error_code.replace(/_/g, " ")}</span> : null}
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">
                      {scan.candidates_new} new &middot; {scan.candidates_changed} changed
                    </TableCell>
                    <TableCell className="text-muted-foreground">{when(scan.started_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
