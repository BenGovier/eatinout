"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import useSWR from "swr"
import { AlertCircle, ImageIcon, Loader2, Pause, Play, Plus, ScanSearch, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { PageHeader } from "@/components/admin/patterns/page-header"
import { SCAN_FREQUENCIES_HOURS, type OfferSource, type SourceHealth } from "@/lib/national/automation/sources"

type ScanImageSync = {
  images_found: number
  images_filtered: number
  unrecognised_hosts: string[]
  offers_considered: number
  images_matched: number
  observations_saved: number
  images_downloaded: number
  stop_reason: string | null
}

const IMAGE_STOP_REASONS: Record<string, string> = {
  scan_failed: "the page scan failed",
  source_unavailable: "source not available for image discovery",
  no_page_html: "the scrape returned no page HTML",
  no_images_found: "no images found on the page",
  all_images_filtered: "every image was filtered out",
  no_offers: "no promotions to match against",
  no_matches: "no image matched a promotion",
  error: "image discovery error",
}

function describeImageSync(s: ScanImageSync): string {
  const parts = [
    `Images: ${s.images_found} found, ${s.images_filtered} filtered, ${s.offers_considered} offers considered, ${s.images_matched} matched, ${s.observations_saved} observations saved, ${s.images_downloaded} downloaded`,
  ]
  if (s.unrecognised_hosts.length) parts.push(`unrecognised image hosts: ${s.unrecognised_hosts.join(", ")}`)
  if (s.stop_reason) parts.push(`stopped: ${IMAGE_STOP_REASONS[s.stop_reason] ?? s.stop_reason}`)
  return parts.join("; ")
}
import type { DbDiagnostic } from "@/lib/national/automation/db-diagnostics"
import { DbDiagnosticDetails, readDiagnostic } from "@/components/admin/national/db-diagnostic-details"

type SourceRow = OfferSource & {
  health: SourceHealth
  brand: { id: string; name: string; slug: string; status: string } | null
}
type Brand = { id: string; name: string; status: string }

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly errors?: Record<string, string>,
    readonly diagnostic?: DbDiagnostic,
  ) {
    super(message)
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", cache: "no-store", ...init })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.success === false) {
    throw new ApiError(body.message ?? "Request failed", res.status, body.code, body.errors, readDiagnostic(body))
  }
  return body as T
}

const fetcher = <T,>(url: string) => request<T>(url)

const HEALTH_LABEL: Record<SourceHealth, string> = {
  pending: "Awaiting verification",
  paused: "Paused",
  not_scanned: "Not scanned yet",
  healthy: "Healthy",
  degraded: "Recent failures",
  failing: "Failing",
}

const HEALTH_VARIANT: Record<SourceHealth, "default" | "secondary" | "destructive" | "outline"> = {
  pending: "outline",
  paused: "secondary",
  not_scanned: "secondary",
  healthy: "default",
  degraded: "outline",
  failing: "destructive",
}

const STATUS_LABEL: Record<OfferSource["status"], string> = {
  pending_verification: "Pending verification",
  active: "Enabled",
  paused: "Paused",
}

function frequencyLabel(hours: number) {
  if (hours < 24) return `Every ${hours} hours`
  if (hours === 24) return "Daily"
  if (hours === 168) return "Weekly"
  return `Every ${hours / 24} days`
}

function formatDateTime(value: string | null) {
  if (!value) return "Never"
  const date = new Date(value)
  if (isNaN(date.getTime())) return "—"
  return date.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null
  return (
    <p id={id} className="text-sm text-destructive">
      {message}
    </p>
  )
}

function AddSourceDialog({
  open,
  onOpenChange,
  brands,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  brands: Brand[]
  onCreated: () => void
}) {
  const [brandId, setBrandId] = useState("")
  const [url, setUrl] = useState("")
  const [label, setLabel] = useState("")
  const [frequency, setFrequency] = useState("24")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const selectable = brands.filter((brand) => brand.status !== "archived")

  function reset() {
    setBrandId("")
    setUrl("")
    setLabel("")
    setFrequency("24")
    setErrors({})
    setFormError(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setErrors({})
    setFormError(null)
    try {
      await request("/api/admin/national/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand_id: brandId,
          url,
          label: label || null,
          source_type: "official_page",
          scan_frequency_hours: Number(frequency),
        }),
      })
      reset()
      onOpenChange(false)
      onCreated()
    } catch (error) {
      if (error instanceof ApiError && error.errors) setErrors(error.errors)
      setFormError(error instanceof Error ? error.message : "Failed to add source")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset()
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          <DialogHeader>
            <DialogTitle>Add source</DialogTitle>
            <DialogDescription>
              New sources start as pending verification and are never scanned until permission and terms are recorded and the
              source is enabled.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            <Label htmlFor="source-brand">Brand</Label>
            <Select value={brandId} onValueChange={setBrandId}>
              <SelectTrigger id="source-brand" aria-invalid={Boolean(errors.brand_id)} aria-describedby="source-brand-error">
                <SelectValue placeholder={selectable.length ? "Select a brand" : "No brands available"} />
              </SelectTrigger>
              <SelectContent>
                {selectable.map((brand) => (
                  <SelectItem key={brand.id} value={brand.id}>
                    {brand.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">
              {"Brand not listed? "}
              <Link href="/admin/national/brands" className="font-medium text-foreground underline underline-offset-4">
                Create it on the Brands page
              </Link>
            </p>
            <FieldError id="source-brand-error" message={errors.brand_id} />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="source-type">Source type</Label>
            <Select value="official_page" disabled>
              <SelectTrigger id="source-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="official_page">Official website page</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">Affiliate feeds will be available in a later phase.</p>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="source-url">Page URL</Label>
            <Input
              id="source-url"
              type="url"
              inputMode="url"
              placeholder="https://www.example.com/offers"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              aria-invalid={Boolean(errors.url)}
              aria-describedby="source-url-error"
              required
            />
            <FieldError id="source-url-error" message={errors.url} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="source-label">Label (optional)</Label>
              <Input
                id="source-label"
                value={label}
                maxLength={120}
                onChange={(event) => setLabel(event.target.value)}
                placeholder="Student offers page"
              />
              <FieldError id="source-label-error" message={errors.label} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="source-frequency">Scan frequency</Label>
              <Select value={frequency} onValueChange={setFrequency}>
                <SelectTrigger id="source-frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SCAN_FREQUENCIES_HOURS.map((hours) => (
                    <SelectItem key={hours} value={String(hours)}>
                      {frequencyLabel(hours)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {formError ? (
            <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              {formError}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !brandId || !url}>
              {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
              Add source
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function VerifyDialog({ source, onClose, onSaved }: { source: SourceRow | null; onClose: () => void; onSaved: () => void }) {
  const [permission, setPermission] = useState(false)
  const [terms, setTerms] = useState(false)
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)

  if (source && loadedFor !== source.id) {
    setLoadedFor(source.id)
    setPermission(source.permission_verified)
    setTerms(source.terms_verified)
    setNote(source.verification_note ?? "")
    setError(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!source) return
    setSaving(true)
    setError(null)
    try {
      await request(`/api/admin/national/sources/${source.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", permission_verified: permission, terms_verified: terms, verification_note: note }),
      })
      onSaved()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save verification")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={Boolean(source)}
      onOpenChange={(open) => {
        if (!open) {
          setLoadedFor(null)
          onClose()
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>Record verification</DialogTitle>
            <DialogDescription className="break-all">{source?.url}</DialogDescription>
          </DialogHeader>
          <div className="flex items-start gap-3">
            <Checkbox id="verify-permission" checked={permission} onCheckedChange={(value) => setPermission(value === true)} />
            <Label htmlFor="verify-permission" className="flex flex-col items-start gap-1 font-normal leading-relaxed">
              <span className="font-medium">Permission confirmed</span>
              <span className="text-muted-foreground">The brand or its affiliate programme allows us to list offers from this page.</span>
            </Label>
          </div>
          <div className="flex items-start gap-3">
            <Checkbox id="verify-terms" checked={terms} onCheckedChange={(value) => setTerms(value === true)} />
            <Label htmlFor="verify-terms" className="flex flex-col items-start gap-1 font-normal leading-relaxed">
              <span className="font-medium">Website terms reviewed</span>
              <span className="text-muted-foreground">{"The site's terms and robots rules allow automated reading of this page."}</span>
            </Label>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="verify-note">Verification note</Label>
            <Textarea
              id="verify-note"
              value={note}
              maxLength={1000}
              rows={3}
              onChange={(event) => setNote(event.target.value)}
              placeholder="e.g. Approved by the Awin programme manager on 7 Dec 2026"
            />
            <p className="text-sm text-muted-foreground">Required when both checks are confirmed.</p>
          </div>
          {source?.status === "active" && (!permission || !terms) ? (
            <p className="text-sm text-muted-foreground">Removing a confirmation returns this source to pending verification.</p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
              Save verification
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type ImageObservation = {
  id: string
  image_url: string
  page_url: string
  method: "card" | "hero" | "og_image"
  basis: string
  heading: string | null
  offer_title: string | null
  image_id: string | null
  first_seen_at: string
  last_seen_at: string
  content_changed_at: string | null
  superseded_at: string | null
}

const METHOD_LABEL: Record<ImageObservation["method"], string> = {
  card: "Promotion card",
  hero: "Page hero",
  og_image: "Page share image",
}

function observationStatus(observation: ImageObservation, reuseAuthorised: boolean) {
  if (observation.superseded_at) return { label: "Replaced", variant: "secondary" as const }
  if (observation.image_id) return { label: "In use", variant: "default" as const }
  if (!reuseAuthorised) return { label: "Not authorised", variant: "outline" as const }
  return { label: "Awaiting copy", variant: "outline" as const }
}

function ImagePolicyDialog({ source, onClose, onSaved }: { source: SourceRow | null; onClose: () => void; onSaved: () => void }) {
  const [hosts, setHosts] = useState("")
  const [reuse, setReuse] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const { data, error: loadError, isLoading } = useSWR<{ observations: ImageObservation[] }>(
    source ? `/api/admin/national/sources/${source.id}/images` : null,
    fetcher,
  )

  if (source && loadedFor !== source.id) {
    setLoadedFor(source.id)
    setHosts((source.image_hosts ?? []).join("\n"))
    setReuse(source.image_reuse_authorised)
    setErrors({})
    setError(null)
  }

  const permissionRecorded = Boolean(source?.permission_verified && source?.verified_at)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!source) return
    setSaving(true)
    setErrors({})
    setError(null)
    try {
      await request(`/api/admin/national/sources/${source.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "image_policy",
          image_reuse_authorised: reuse,
          image_hosts: hosts
            .split(/[\s,]+/)
            .map((host) => host.trim())
            .filter(Boolean),
        }),
      })
      onSaved()
      onClose()
    } catch (err) {
      if (err instanceof ApiError && err.errors) setErrors(err.errors)
      setError(err instanceof Error ? err.message : "Failed to save image settings")
    } finally {
      setSaving(false)
    }
  }

  const observations = data?.observations ?? []

  return (
    <Dialog
      open={Boolean(source)}
      onOpenChange={(open) => {
        if (!open) {
          setLoadedFor(null)
          onClose()
        }
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={submit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>Official images</DialogTitle>
            <DialogDescription className="break-all">{source?.url}</DialogDescription>
          </DialogHeader>

          <div className="flex items-start gap-3">
            <Checkbox
              id="image-reuse"
              checked={reuse}
              disabled={!permissionRecorded && !reuse}
              onCheckedChange={(value) => setReuse(value === true)}
            />
            <Label htmlFor="image-reuse" className="flex flex-col items-start gap-1 font-normal leading-relaxed">
              <span className="font-medium">Promotional images may be reused</span>
              <span className="text-muted-foreground">
                {permissionRecorded
                  ? "Matched images are copied and kept up to date on every scan. Without this, images are recorded for provenance only."
                  : "Record source permission first."}
              </span>
            </Label>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="image-hosts">Approved image hosts</Label>
            <Textarea
              id="image-hosts"
              rows={3}
              value={hosts}
              onChange={(event) => setHosts(event.target.value)}
              placeholder={"images.example.com\ncdn.example.com"}
              aria-invalid={Boolean(errors.image_hosts)}
              aria-describedby="image-hosts-help image-hosts-error"
            />
            <p id="image-hosts-help" className="text-sm text-muted-foreground">
              {`One exact hostname per line, up to 5. ${source?.allowed_host ?? "The page host"} is always allowed. No wildcards.`}
            </p>
            <FieldError id="image-hosts-error" message={errors.image_hosts} />
          </div>

          <section aria-labelledby="image-provenance" className="flex flex-col gap-3">
            <h3 id="image-provenance" className="text-sm font-medium">
              Discovered images
            </h3>
            {isLoading ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Loading
              </p>
            ) : loadError ? (
              <p role="alert" className="text-sm text-destructive">
                {loadError instanceof Error ? loadError.message : "Could not load discovered images"}
              </p>
            ) : observations.length === 0 ? (
              <p className="text-sm text-muted-foreground">No images have been matched to promotions on this page yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
                {observations.map((observation) => {
                  const status = observationStatus(observation, Boolean(source?.image_reuse_authorised))
                  return (
                    <li key={observation.id} className="flex flex-col gap-1.5 p-3 text-sm">
                      <div className="flex items-start justify-between gap-3">
                        <span className="font-medium text-pretty">
                          {observation.offer_title ?? observation.heading ?? "Untitled promotion"}
                        </span>
                        <Badge variant={status.variant}>{status.label}</Badge>
                      </div>
                      <a
                        href={observation.image_url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="break-all text-muted-foreground underline underline-offset-4"
                      >
                        {observation.image_url}
                      </a>
                      <p className="text-muted-foreground">
                        {`${METHOD_LABEL[observation.method]} · first seen ${formatDateTime(observation.first_seen_at)} · last seen ${formatDateTime(observation.last_seen_at)}`}
                        {observation.content_changed_at
                          ? ` · artwork changed ${formatDateTime(observation.content_changed_at)}`
                          : ""}
                      </p>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
              Save image settings
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function SourceActions({
  source,
  onVerify,
  onImages,
  onChanged,
  layout = "column",
}: {
  source: SourceRow
  onVerify: () => void
  onImages: () => void
  onChanged: (message: string | null) => void
  layout?: "column" | "row"
}) {
  const [busy, setBusy] = useState(false)
  const verified = source.permission_verified && source.terms_verified

  async function setStatus(status: "active" | "paused") {
    setBusy(true)
    try {
      await request(`/api/admin/national/sources/${source.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_status", status }),
      })
      onChanged(null)
    } catch (error) {
      onChanged(error instanceof Error ? error.message : "Failed to update source")
    } finally {
      setBusy(false)
    }
  }

  async function scanNow() {
    setBusy(true)
    try {
      const result = await request<{
        message: string
        sources: { candidates_new: number; candidates_changed: number; image_sync?: ScanImageSync | null }[]
      }>(
        "/api/admin/national/automation/scan",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh: true, source_id: source.id }),
        },
      )
      const found = result.sources.reduce((sum, s) => sum + s.candidates_new + s.candidates_changed, 0)
      const images = result.sources.map((s) => s.image_sync).find((s): s is ScanImageSync => Boolean(s))
      onChanged(
        `${result.message}: ${found} candidate${found === 1 ? "" : "s"} sent to the Approval Queue` +
          (images ? `. ${describeImageSync(images)}` : ""),
      )
    } catch (error) {
      onChanged(error instanceof Error ? error.message : "Scan failed")
    } finally {
      setBusy(false)
    }
  }

  const scannable = source.status === "active" && Boolean(source.verified_at)

  return (
    <div
      className={
        layout === "row" ? "grid grid-cols-3 gap-2" : "flex flex-col items-stretch gap-1.5"
      }
    >
      <Button
        variant="outline"
        size="sm"
        disabled={busy || !scannable}
        title={scannable ? undefined : "Enable a verified source to scan it"}
        onClick={scanNow}
      >
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <ScanSearch className="size-4" aria-hidden="true" />}
        Scan now
      </Button>
      <Button variant="outline" size="sm" onClick={onVerify}>
        <ShieldCheck className="size-4" aria-hidden="true" />
        Verify
      </Button>
      <Button variant="outline" size="sm" onClick={onImages}>
        <ImageIcon className="size-4" aria-hidden="true" />
        Images
      </Button>
      {source.status === "active" ? (
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setStatus("paused")}>
          <Pause className="size-4" aria-hidden="true" />
          Pause
        </Button>
      ) : (
        <Button
          size="sm"
          disabled={busy || !verified}
          title={verified ? undefined : "Record verification first"}
          onClick={() => setStatus("active")}
        >
          <Play className="size-4" aria-hidden="true" />
          Enable
        </Button>
      )}
    </div>
  )
}

export function SourceManager() {
  const sources = useSWR<{ sources: SourceRow[] }>("/api/admin/national/sources", fetcher)
  const brands = useSWR<{ brands: Brand[] }>("/api/admin/national/brands", fetcher)
  const [adding, setAdding] = useState(false)
  const [verifying, setVerifying] = useState<SourceRow | null>(null)
  const [imaging, setImaging] = useState<SourceRow | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const error = sources.error as ApiError | undefined
  const rows = sources.data?.sources ?? []
  const migrationMissing = error?.code === "missing_table"

  return (
    <div className="flex flex-col">
      <PageHeader
        title="Source Manager"
        description="Approved brand pages the offer scanner may read. Sources are only scanned once verified and enabled."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/admin/national/brands">Manage brands</Link>
            </Button>
            <Button onClick={() => setAdding(true)} disabled={migrationMissing || !brands.data}>
              <Plus className="size-4" aria-hidden="true" />
              Add source
            </Button>
          </>
        }
      />

      {actionError ? (
        <p role="alert" className="mb-4 flex items-center gap-2 text-sm text-destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          {actionError}
        </p>
      ) : null}

      <Card>
        <CardContent className="p-0">
          {sources.isLoading ? (
            <div className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              Loading sources
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-2 p-10 text-center">
              <AlertCircle className="size-5 text-destructive" aria-hidden="true" />
              <p className="font-medium text-foreground">{migrationMissing ? "Automation not installed" : "Could not load sources"}</p>
              <p className="max-w-md text-pretty text-sm leading-relaxed text-muted-foreground">{error.message}</p>
              <div className="w-full max-w-md text-left">
                <DbDiagnosticDetails diagnostic={error.diagnostic} />
              </div>
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 p-10 text-center">
              <p className="font-medium text-foreground">No sources yet</p>
              <p className="max-w-md text-pretty text-sm leading-relaxed text-muted-foreground">
                Add a brand&apos;s official offers page to start building the scan list.
              </p>
            </div>
          ) : (
            <>
            <ul className="flex flex-col divide-y divide-border md:hidden" aria-label="Sources">
              {rows.map((source) => (
                <li key={source.id} className="flex flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium text-foreground">{source.brand?.name ?? source.brand_id}</span>
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="truncate text-sm text-muted-foreground underline-offset-4 hover:underline"
                      >
                        {source.label ? `${source.label} · ${source.allowed_host}` : source.url}
                      </a>
                    </div>
                    <Badge className="shrink-0" variant={source.status === "active" ? "default" : "outline"}>
                      {STATUS_LABEL[source.status]}
                    </Badge>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                    <div className="flex flex-col gap-0.5">
                      <dt className="text-xs text-muted-foreground">Verification</dt>
                      <dd className="text-foreground">
                        {source.permission_verified ? "Permission: yes" : "Permission: no"}
                        <br />
                        {source.terms_verified ? "Terms: reviewed" : "Terms: not reviewed"}
                        <br />
                        {source.image_reuse_authorised ? "Images: authorised" : "Images: not authorised"}
                      </dd>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <dt className="text-xs text-muted-foreground">Health</dt>
                      <dd className="flex flex-col items-start gap-1">
                        <Badge variant={HEALTH_VARIANT[source.health]}>{HEALTH_LABEL[source.health]}</Badge>
                        {source.consecutive_failures > 0 ? (
                          <span className="text-xs text-muted-foreground">
                            {source.consecutive_failures} consecutive{" "}
                            {source.consecutive_failures === 1 ? "failure" : "failures"}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                    <div className="col-span-2 flex flex-col gap-0.5">
                      <dt className="text-xs text-muted-foreground">Scanning</dt>
                      <dd className="text-foreground">
                        {frequencyLabel(source.scan_frequency_hours)} · Last success:{" "}
                        {formatDateTime(source.last_success_at)} · Offers found:{" "}
                        {source.discovered_offer_count ?? "—"}
                      </dd>
                    </div>
                  </dl>
                  <SourceActions
                    source={source}
                    layout="row"
                    onVerify={() => setVerifying(source)}
                    onImages={() => setImaging(source)}
                    onChanged={(message) => {
                      setActionError(message)
                      sources.mutate()
                    }}
                  />
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Source</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Verification</TableHead>
                  <TableHead>Scanning</TableHead>
                  <TableHead>Health</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((source) => (
                  <TableRow key={source.id}>
                    <TableCell className="max-w-56">
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium text-foreground">{source.brand?.name ?? source.brand_id}</span>
                        <a
                          href={source.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate text-sm text-muted-foreground underline-offset-4 hover:underline"
                        >
                          {source.label ? `${source.label} · ${source.allowed_host}` : source.url}
                        </a>
                        <span className="text-xs text-muted-foreground">
                          {source.source_type === "official_page" ? "Official website page" : "Affiliate feed"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={source.status === "active" ? "default" : "outline"}>{STATUS_LABEL[source.status]}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      <div className="flex flex-col gap-0.5">
                        <span className={source.permission_verified ? "text-foreground" : "text-muted-foreground"}>
                          {source.permission_verified ? "Permission: yes" : "Permission: no"}
                        </span>
                        <span className={source.terms_verified ? "text-foreground" : "text-muted-foreground"}>
                          {source.terms_verified ? "Terms: reviewed" : "Terms: not reviewed"}
                        </span>
                        <span className={source.image_reuse_authorised ? "text-foreground" : "text-muted-foreground"}>
                          {source.image_reuse_authorised
                            ? `Images: authorised${source.image_hosts?.length ? ` (+${source.image_hosts.length} hosts)` : ""}`
                            : "Images: not authorised"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-foreground">{frequencyLabel(source.scan_frequency_hours)}</span>
                        <span className="text-xs text-muted-foreground">
                          Last success: {formatDateTime(source.last_success_at)}
                        </span>
                        <span className="text-xs tabular-nums text-muted-foreground">
                          Offers found: {source.discovered_offer_count ?? "—"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <Badge variant={HEALTH_VARIANT[source.health]}>{HEALTH_LABEL[source.health]}</Badge>
                        {source.consecutive_failures > 0 ? (
                          <span className="text-xs text-muted-foreground">
                            {source.consecutive_failures} consecutive {source.consecutive_failures === 1 ? "failure" : "failures"}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <SourceActions
                        source={source}
                        onVerify={() => setVerifying(source)}
                        onImages={() => setImaging(source)}
                        onChanged={(message) => {
                          setActionError(message)
                          sources.mutate()
                        }}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </div>
            </>
          )}
        </CardContent>
      </Card>

      <AddSourceDialog
        open={adding}
        onOpenChange={setAdding}
        brands={brands.data?.brands ?? []}
        onCreated={() => sources.mutate()}
      />
      <VerifyDialog source={verifying} onClose={() => setVerifying(null)} onSaved={() => sources.mutate()} />
      <ImagePolicyDialog source={imaging} onClose={() => setImaging(null)} onSaved={() => sources.mutate()} />
    </div>
  )
}
