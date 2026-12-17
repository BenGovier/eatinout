"use client"

import { useState } from "react"
import Link from "next/link"
import useSWR from "swr"
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  EyeOff,
  Loader2,
  RefreshCw,
  ScanSearch,
  ShieldQuestion,
  Tags,
  Wrench,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PageHeader } from "@/components/admin/patterns/page-header"
import type { ReviewDashboard as Dashboard, ReviewItem, ReviewItemKind } from "@/lib/national/merchant-management"

type Response = Dashboard & { success: boolean; message?: string }

async function fetcher(url: string): Promise<Response> {
  const res = await fetch(url, { credentials: "include", cache: "no-store" })
  const body = (await res.json().catch(() => ({}))) as Response
  if (!res.ok || !body.success) throw new Error(body.message || "Failed to load the review dashboard")
  return body
}

const KIND: Record<ReviewItemKind, { label: string; icon: typeof EyeOff; tone: string }> = {
  hidden: { label: "Hidden", icon: EyeOff, tone: "border-red-200 bg-red-50 text-red-700" },
  deadline_soon: { label: "Due soon", icon: CalendarClock, tone: "border-amber-200 bg-amber-50 text-amber-800" },
  renewal_review: { label: "Renewal check", icon: RefreshCw, tone: "border-blue-200 bg-blue-50 text-blue-700" },
  verification_review: {
    label: "Verification check",
    icon: ShieldQuestion,
    tone: "border-amber-200 bg-amber-50 text-amber-800",
  },
  scan_failed: { label: "Scan failed", icon: ScanSearch, tone: "border-orange-200 bg-orange-50 text-orange-800" },
  classification_review: { label: "Categories needed", icon: Tags, tone: "border-border bg-muted text-foreground" },
  setup: { label: "Setup", icon: Wrench, tone: "border-border bg-muted text-muted-foreground" },
}

const FILTERS: { value: "all" | ReviewItemKind; label: string; count: (c: Dashboard["counts"]) => number }[] = [
  {
    value: "all",
    label: "All",
    count: (c) =>
      c.hidden +
      c.deadlineSoon +
      c.renewalReview +
      (c.verificationReview ?? 0) +
      c.scanFailed +
      (c.classificationReview ?? 0) +
      c.setup,
  },
  { value: "classification_review", label: "Categories", count: (c) => c.classificationReview ?? 0 },
  { value: "hidden", label: "Hidden", count: (c) => c.hidden },
  { value: "deadline_soon", label: "Due soon", count: (c) => c.deadlineSoon },
  { value: "renewal_review", label: "Renewal checks", count: (c) => c.renewalReview },
  { value: "verification_review", label: "Verification checks", count: (c) => c.verificationReview ?? 0 },
  { value: "scan_failed", label: "Scan failures", count: (c) => c.scanFailed },
  { value: "setup", label: "Setup", count: (c) => c.setup },
]

function formatDate(iso: string | null) {
  if (!iso) return "—"
  const date = new Date(iso)
  if (isNaN(date.getTime())) return "—"
  return date.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })
}

async function post(url: string) {
  const res = await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: "{}" })
  const body = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string }
  if (!res.ok || !body.success) throw new Error(body.message || "The action failed")
  return body.message ?? "Done"
}

export function ItemRow({ item, onDone }: { item: ReviewItem; onDone: () => void }) {
  const [busy, setBusy] = useState<"confirm" | "resolve" | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const kind = KIND[item.kind]
  const Icon = kind.icon

  async function run(action: "confirm" | "resolve") {
    setBusy(action)
    setResult(null)
    try {
      const url =
        action === "confirm"
          ? `/api/admin/national/brands/${item.brandId}/offers/${item.offerId}/confirm-review`
          : `/api/admin/national/tasks/${item.taskId}/resolve`
      setResult({ ok: true, text: await post(url) })
      onDone()
    } catch (error) {
      setResult({ ok: false, text: error instanceof Error ? error.message : "The action failed" })
    } finally {
      setBusy(null)
    }
  }

  return (
    <li className="flex flex-col gap-3 border-b border-border p-4 last:border-b-0 md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 gap-3">
        <span className={`mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md border ${kind.tone}`}>
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">{item.title}</span>
            <Badge variant="outline" className="font-normal">
              {item.brandName}
            </Badge>
            <span className="sr-only">Type: {kind.label}</span>
          </div>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">{item.detail}</p>
          {item.dueAt && item.kind !== "setup" ? (
            <p className="text-xs text-muted-foreground">
              {item.kind === "renewal_review" ||
              item.kind === "verification_review" ||
              item.kind === "scan_failed" ||
              item.kind === "classification_review"
                ? "Raised"
                : "Deadline"}{" "}
              {formatDate(item.dueAt)}
            </p>
          ) : null}
          {result ? (
            <p role="status" className={`text-xs ${result.ok ? "text-green-700" : "text-destructive"}`}>
              {result.text}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">
        {item.canConfirmReview && item.offerId ? (
          <Button size="sm" onClick={() => run("confirm")} disabled={busy !== null}>
            {busy === "confirm" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="size-4" aria-hidden="true" />}
            Still running: confirm 7 days
          </Button>
        ) : null}
        {item.candidateId ? (
          <Button size="sm" variant="outline" asChild>
            <Link href="/admin/national/approvals">Review candidate</Link>
          </Button>
        ) : null}
        {item.taskId ? (
          <Button size="sm" variant="outline" onClick={() => run("resolve")} disabled={busy !== null}>
            {busy === "resolve" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
            Mark resolved
          </Button>
        ) : null}
        {item.kind === "scan_failed" ? (
          <Button size="sm" variant="outline" asChild>
            <Link href="/admin/national/scans">Scan history</Link>
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" asChild>
          <Link href={item.offerId ? `/admin/national/brands/${item.brandId}/offers/${item.offerId}` : `/admin/national/brands/${item.brandId}`}>
            Open
            <ChevronRight className="size-4" aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </li>
  )
}

export function ReviewDashboard() {
  const { data, error, isLoading, mutate, isValidating } = useSWR("/api/admin/national/review", fetcher, { revalidateOnFocus: true })
  const [filter, setFilter] = useState<"all" | ReviewItemKind>("all")
  const items = data ? data.items.filter((item) => filter === "all" || item.kind === filter) : []

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Review"
        description="Everything across national merchants that needs a decision, most urgent first. Offers past their deadline are hidden from the public automatically."
        actions={
          <>
            {data && data.counts.pendingApprovals > 0 ? (
              <Button variant="outline" asChild>
                <Link href="/admin/national/approvals">{data.counts.pendingApprovals} pending approvals</Link>
              </Button>
            ) : null}
            <Button variant="outline" onClick={() => mutate()} disabled={isValidating}>
              <RefreshCw className={`size-4 ${isValidating ? "animate-spin" : ""}`} aria-hidden="true" />
              Refresh
            </Button>
          </>
        }
      />

      {data && !data.lifecycleInstalled ? (
        <div role="alert" className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          The merchant management database update is not installed yet, so expiry, review deadlines and renewal checks are not shown.
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="flex gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {error instanceof Error ? error.message : "Failed to load the review dashboard"}
        </div>
      ) : null}

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading
        </div>
      ) : null}

      {data ? (
        <>
          <div role="tablist" aria-label="Filter review items" className="flex flex-wrap gap-2">
            {FILTERS.map((option) => {
              const count = option.count(data.counts)
              const active = filter === option.value
              return (
                <Button
                  key={option.value}
                  role="tab"
                  aria-selected={active}
                  size="sm"
                  variant={active ? "default" : "outline"}
                  onClick={() => setFilter(option.value)}
                >
                  {option.label}
                  <span className={`rounded-full px-1.5 text-xs tabular-nums ${active ? "bg-primary-foreground/20" : "bg-muted"}`}>{count}</span>
                </Button>
              )
            })}
          </div>

          <Card>
            <CardContent className="p-0">
              {items.length === 0 ? (
                <div className="flex flex-col items-center gap-2 p-10 text-center">
                  <CheckCircle2 className="size-6 text-green-600" aria-hidden="true" />
                  <p className="text-sm font-medium text-foreground">Nothing needs attention</p>
                  <p className="text-sm text-muted-foreground">New items appear here as deadlines approach or scans need a decision.</p>
                </div>
              ) : (
                <ul aria-label="Review items">
                  {items.map((item) => (
                    <ItemRow key={item.key} item={item} onDone={() => mutate()} />
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <section aria-labelledby="merchant-health" className="flex flex-col gap-3">
            <div className="flex items-end justify-between gap-4">
              <h2 id="merchant-health" className="text-lg font-semibold text-foreground">
                Merchant health
              </h2>
              <Button size="sm" variant="outline" asChild>
                <Link href="/admin/national/brands">Manage merchants</Link>
              </Button>
            </div>
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Merchant</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Live offers</TableHead>
                      <TableHead>Next deadline</TableHead>
                      <TableHead>Last scan</TableHead>
                      <TableHead className="text-right">Open items</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.merchants.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                          No merchants yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      data.merchants.map((merchant) => (
                        <TableRow key={merchant.id}>
                          <TableCell>
                            <Link href={`/admin/national/brands/${merchant.id}`} className="font-medium text-foreground hover:underline">
                              {merchant.name}
                            </Link>
                            {merchant.issues.length > 0 ? (
                              <p className="text-xs text-muted-foreground">{merchant.issues.join(" · ")}</p>
                            ) : null}
                          </TableCell>
                          <TableCell className="capitalize">{merchant.status}</TableCell>
                          <TableCell className="text-right tabular-nums">{merchant.liveOffers}</TableCell>
                          <TableCell>{formatDate(merchant.nextDeadline)}</TableCell>
                          <TableCell>
                            <span className={merchant.lastScanFailed ? "text-destructive" : undefined}>
                              {formatDate(merchant.lastScanAt)}
                              {merchant.lastScanFailed ? " (failed)" : ""}
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {merchant.openItems + merchant.pendingApprovals > 0 ? (
                              <Badge variant="secondary">{merchant.openItems + merchant.pendingApprovals}</Badge>
                            ) : (
                              <span className="text-muted-foreground">0</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </section>
        </>
      ) : null}
    </div>
  )
}
