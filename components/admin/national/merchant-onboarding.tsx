"use client"

import { useState, type FormEvent } from "react"
import useSWR from "swr"
import { CheckCircle2, ImageIcon, Inbox, Loader2, Pause, Play, RefreshCw, ScanSearch, ShieldCheck } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  HEALTH_LABEL,
  HEALTH_VARIANT,
  ImagePolicyDialog,
  STATUS_LABEL,
  VerifyDialog,
  formatDateTime,
  type SourceRow,
} from "@/components/admin/national/source-manager"
import { CandidateActions, KIND_LABEL, ReviewDialog, text, type Candidate } from "@/components/admin/national/approval-queue"

type Notice = { message: string; isWarning: boolean }

type ScanRow = {
  id: string
  source_id: string
  status: string
  started_at: string
  finished_at: string | null
  candidates_new?: number | null
  candidates_changed?: number | null
  candidates_duplicate?: number | null
  error_code?: string | null
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", cache: "no-store", ...init })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.success === false) {
    const fieldError = body.errors ? Object.values(body.errors as Record<string, string>)[0] : null
    throw new Error(body.message ?? fieldError ?? "Request failed")
  }
  return body as T
}

const fetcher = <T,>(url: string) => request<T>(url)

const SOURCES_KEY = "/api/admin/national/sources"
const candidatesKey = (brandId: string) =>
  `/api/admin/national/automation/candidates?status=pending&brand_id=${encodeURIComponent(brandId)}`

function pickSource(sources: SourceRow[] | undefined, brandId: string) {
  const mine = (sources ?? []).filter((source) => source.brand_id === brandId)
  return mine.find((source) => source.status === "active") ?? mine[0] ?? null
}

function Step({ done, label }: { done: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      {done ? (
        <CheckCircle2 className="size-4 text-green-700" aria-hidden="true" />
      ) : (
        <span className="size-4 rounded-full border border-gray-300" aria-hidden="true" />
      )}
      <span className={done ? "text-gray-900" : "text-gray-500"}>{label}</span>
      <span className="sr-only">{done ? "(done)" : "(to do)"}</span>
    </li>
  )
}

export function MerchantSourceCard({
  brandId,
  archived,
  websiteUrl,
  onNotice,
}: {
  brandId: string
  archived: boolean
  websiteUrl: string | null
  onNotice: (notice: Notice) => void
}) {
  const sources = useSWR<{ sources: SourceRow[] }>(SOURCES_KEY, fetcher)
  const source = pickSource(sources.data?.sources, brandId)
  const scans = useSWR<{ scans: ScanRow[] }>(
    source ? `/api/admin/national/automation/scans?source_id=${source.id}` : null,
    fetcher,
  )
  const candidates = useSWR<{ candidates: Candidate[] }>(candidatesKey(brandId), fetcher)

  const [url, setUrl] = useState<string | null>(null)
  const [urlError, setUrlError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [togglingStatus, setTogglingStatus] = useState(false)
  const [scanSummary, setScanSummary] = useState<string | null>(null)
  const [verifying, setVerifying] = useState<SourceRow | null>(null)
  const [imagePolicy, setImagePolicy] = useState<SourceRow | null>(null)

  const urlValue = url ?? source?.url ?? websiteUrl ?? ""
  const urlDirty = urlValue.trim() !== (source?.url ?? "")
  const verified = Boolean(source?.permission_verified && source?.terms_verified)
  const enabled = source?.status === "active"
  const scannable = enabled && Boolean(source?.verified_at)

  async function saveUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || !urlDirty) return
    setSaving(true)
    setUrlError(null)
    try {
      if (source) {
        await request(`/api/admin/national/sources/${source.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "update", url: urlValue.trim() }),
        })
        onNotice({
          message: "Offer source URL updated. Record verification for the new page before scanning.",
          isWarning: false,
        })
      } else {
        await request(SOURCES_KEY, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ brand_id: brandId, url: urlValue.trim() }),
        })
        onNotice({ message: "Offer source added. Record verification next.", isWarning: false })
      }
      setUrl(null)
      await sources.mutate()
    } catch (error) {
      setUrlError(error instanceof Error ? error.message : "Failed to save the source")
    } finally {
      setSaving(false)
    }
  }

  async function setStatus(status: "active" | "paused") {
    if (!source) return
    setTogglingStatus(true)
    try {
      await request(`/api/admin/national/sources/${source.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_status", status }),
      })
      await sources.mutate()
    } catch (error) {
      onNotice({ message: error instanceof Error ? error.message : "Failed to update source", isWarning: true })
    } finally {
      setTogglingStatus(false)
    }
  }

  async function scanNow(force = false) {
    if (!source || scanning) return
    setScanning(true)
    setScanSummary(null)
    try {
      const result = await request<{
        message: string
        sources: { candidates_new: number; candidates_changed: number; extraction_status?: string | null }[]
      }>("/api/admin/national/automation/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh: force, source_id: source.id }),
      })
      const found = result.sources.reduce((sum, s) => sum + s.candidates_new + s.candidates_changed, 0)
      const extracted = result.sources.some((s) => s.extraction_status === "succeeded")
      setScanSummary(
        found > 0
          ? `${result.message}. ${found} offer${found === 1 ? "" : "s"} added to Pending approvals below.`
          : extracted
            ? `${result.message}. No new or changed offers were found.`
            : `${result.message}.`,
      )
      await Promise.all([sources.mutate(), scans.mutate(), candidates.mutate()])
    } catch (error) {
      setScanSummary(null)
      onNotice({ message: error instanceof Error ? error.message : "Scan failed", isWarning: true })
    } finally {
      setScanning(false)
    }
  }

  const recentScans = (scans.data?.scans ?? []).slice(0, 5)

  return (
    <Card className="shadow-md">
      <CardHeader className="space-y-1.5">
        <CardTitle className="text-red-700">Offer source and scanning</CardTitle>
        <CardDescription>
          Add the merchant&apos;s official offers page, record permission, then scan it for offers.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <ol className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:gap-x-6" aria-label="Scanning setup">
          <Step done={Boolean(source)} label="Source URL saved" />
          <Step done={verified} label="Permission recorded" />
          <Step done={enabled} label="Source enabled" />
          <Step done={Boolean(source?.last_scan_at)} label="First scan run" />
        </ol>

        <form onSubmit={saveUrl} className="flex flex-col gap-2" noValidate>
          <Label htmlFor="merchant-source-url">Official offer source URL</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="merchant-source-url"
              type="url"
              inputMode="url"
              placeholder="https://www.example.com/offers"
              value={urlValue}
              disabled={archived || sources.isLoading}
              aria-invalid={Boolean(urlError)}
              aria-describedby={urlError ? "merchant-source-url-error" : "merchant-source-url-hint"}
              onChange={(event) => {
                setUrl(event.target.value)
                setUrlError(null)
              }}
            />
            <Button type="submit" variant="outline" disabled={archived || saving || !urlDirty || !urlValue.trim()}>
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {source ? "Update URL" : "Save URL"}
            </Button>
          </div>
          {urlError ? (
            <p id="merchant-source-url-error" className="text-sm text-destructive">
              {urlError}
            </p>
          ) : (
            <p id="merchant-source-url-hint" className="text-xs text-gray-500">
              {source
                ? "Changing the URL resets verification so the new page can be checked."
                : "Defaults to the merchant website. Use the page that lists the merchant's own offers."}
            </p>
          )}
        </form>

        {sources.error && (
          <p className="text-sm text-amber-700" role="alert">
            The offer source could not be loaded. Try refreshing the page.
          </p>
        )}

        {source && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="outline">{STATUS_LABEL[source.status]}</Badge>
              <Badge variant={HEALTH_VARIANT[source.health]}>{HEALTH_LABEL[source.health]}</Badge>
              <span className="text-gray-500">Last scanned {formatDateTime(source.last_scan_at)}</span>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Button
                size="lg"
                className="bg-red-600 text-white hover:bg-red-700"
                disabled={archived || scanning || !scannable}
                aria-describedby={scannable ? undefined : "merchant-scan-hint"}
                onClick={() => scanNow(false)}
              >
                {scanning ? (
                  <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                ) : (
                  <ScanSearch className="size-5" aria-hidden="true" />
                )}
                {scanning ? "Scanning…" : "Scan now"}
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={archived || scanning || !scannable}
                  title="Re-extract even if the page has not changed. Duplicates and the scan allowance still apply."
                  onClick={() => scanNow(true)}
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  Force rescan
                </Button>
                <Button variant="outline" size="sm" onClick={() => setVerifying(source)}>
                  <ShieldCheck className="size-4" aria-hidden="true" />
                  {verified ? "Verification" : "Record verification"}
                </Button>
                {enabled ? (
                  <Button variant="outline" size="sm" disabled={togglingStatus} onClick={() => setStatus("paused")}>
                    <Pause className="size-4" aria-hidden="true" />
                    Pause
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={archived || togglingStatus || !verified}
                    onClick={() => setStatus("active")}
                  >
                    <Play className="size-4" aria-hidden="true" />
                    Enable
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setImagePolicy(source)}>
                  <ImageIcon className="size-4" aria-hidden="true" />
                  Image reuse
                </Button>
              </div>
            </div>
            {!scannable && (
              <p id="merchant-scan-hint" className="text-xs text-gray-500">
                {!verified ? "Record permission and terms verification, then enable the source to scan it." : "Enable the source to scan it."}
              </p>
            )}
            {scanSummary && (
              <p className="rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800" role="status">
                {scanSummary}
              </p>
            )}

            <section aria-labelledby="merchant-scan-results" className="flex flex-col gap-2">
              <h3 id="merchant-scan-results" className="text-sm font-semibold text-gray-900">
                Recent scan results
              </h3>
              {scans.isLoading ? (
                <p className="text-sm text-gray-500">Loading scans…</p>
              ) : recentScans.length === 0 ? (
                <p className="text-sm text-gray-500">No scans yet.</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {recentScans.map((scan) => (
                    <li key={scan.id} className="flex flex-col gap-1 px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-gray-900">{formatDateTime(scan.started_at)}</span>
                      <span className="flex flex-wrap items-center gap-2 text-gray-600">
                        <Badge variant={scan.status === "failed" ? "destructive" : "secondary"}>{scan.status}</Badge>
                        {scan.status === "failed" ? (
                          <span>{scan.error_code ?? "Scan failed"}</span>
                        ) : (
                          <span>
                            {scan.candidates_new ?? 0} new · {scan.candidates_changed ?? 0} changed ·{" "}
                            {scan.candidates_duplicate ?? 0} already known
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </CardContent>

      <VerifyDialog source={verifying} onClose={() => setVerifying(null)} onSaved={() => sources.mutate()} />
      <ImagePolicyDialog source={imagePolicy} onClose={() => setImagePolicy(null)} onSaved={() => sources.mutate()} />
    </Card>
  )
}

export function MerchantPendingApprovalsCard({
  brandId,
  onOffersChanged,
}: {
  brandId: string
  onOffersChanged: () => void
}) {
  const { data, error, isLoading, mutate } = useSWR<{ candidates: Candidate[] }>(candidatesKey(brandId), fetcher)
  const [reviewing, setReviewing] = useState<string | null>(null)
  const pending = data?.candidates ?? []

  return (
    <Card className="shadow-md">
      <CardHeader className="space-y-1.5">
        <CardTitle className="text-red-700">Pending approvals</CardTitle>
        <CardDescription>
          {pending.length > 0
            ? `${pending.length} discovered ${pending.length === 1 ? "offer needs" : "offers need"} review. Edit the details, then approve and publish.`
            : "Offers found by scanning appear here for review."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-gray-500">Loading discovered offers…</p>
        ) : error ? (
          <p className="text-sm text-amber-700" role="alert">
            Discovered offers could not be loaded. Try refreshing the page.
          </p>
        ) : pending.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <Inbox className="size-10 text-gray-300" aria-hidden="true" />
            <p className="text-sm text-gray-500">Nothing waiting. Run a scan to look for new offers.</p>
          </div>
        ) : (
          <ul className="divide-y">
            {pending.map((candidate) => {
              const title = text(candidate.extracted?.title) || "Untitled offer"
              const deal = text(candidate.extracted?.deal_label)
              const endsAt = text(candidate.extracted?.ends_at)
              return (
                <li key={candidate.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-gray-900">{title}</p>
                      <Badge variant="outline">{KIND_LABEL[candidate.candidate_kind]}</Badge>
                    </div>
                    <p className="text-xs text-gray-500">
                      {[deal, endsAt ? `Ends ${endsAt}` : "No expiry found", `Found ${formatDateTime(candidate.created_at)}`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <CandidateActions candidate={candidate} onReview={setReviewing} onFinished={() => mutate()} />
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>

      {reviewing && (
        <ReviewDialog
          candidateId={reviewing}
          onClose={() => setReviewing(null)}
          onReviewed={() => {
            setReviewing(null)
            mutate()
            onOffersChanged()
          }}
        />
      )}
    </Card>
  )
}
