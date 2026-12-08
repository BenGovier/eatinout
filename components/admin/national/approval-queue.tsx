"use client"

import { useState, type FormEvent } from "react"
import useSWR from "swr"
import { AlertCircle, Check, ExternalLink, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { PageHeader } from "@/components/admin/patterns/page-header"
import type { DbDiagnostic } from "@/lib/national/automation/db-diagnostics"
import { describeAutomationReason, storedArtworkUrl } from "@/lib/national/automation/automation-reasons"
import { assessDates, DATE_STATUS_LABEL, londonInstant, type DateFields } from "@/lib/national/automation/date-readiness"
import { DbDiagnosticDetails, readDiagnostic } from "@/components/admin/national/db-diagnostic-details"
import { ReprocessAction } from "@/components/admin/national/reprocess-action"

type Extracted = Record<string, unknown>
type Candidate = {
  id: string
  brand_id: string
  offer_key: string
  content_hash: string
  candidate_kind: "new" | "changed" | "possibly_expired"
  matched_offer_id: string | null
  extracted: Extracted
  evidence: Record<string, unknown>
  review_status: string
  created_at: string
  automation_status?: "exception" | "applied" | null
  automation_reasons?: unknown
  automation_checked_at?: string | null
  brand: { id: string; name: string; slug: string } | null
  source: { id: string; url: string; label: string | null } | null
}
type RelatedOffer = {
  id: string
  title: string
  status: string
  origin: string
  deal_label?: string | null
  description?: string | null
  terms?: string | null
  starts_at?: string | null
  ends_at?: string | null
}
type CandidateDetail = { candidate: Candidate; related_offers: RelatedOffer[]; image_options: string[] }
type ReadinessCheck = { key: string; label: string; ok: boolean; reason: string | null }

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly result?: string,
    readonly errors?: Record<string, string>,
    readonly readiness?: { ready: boolean; checks: ReadinessCheck[] },
    readonly diagnostic?: DbDiagnostic,
  ) {
    super(message)
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", cache: "no-store", ...init })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.success === false) {
    throw new ApiError(body.message ?? "Request failed", res.status, body.result, body.errors, body.readiness, readDiagnostic(body))
  }
  return body as T
}

const MAX_IMAGE_BYTES = 4 * 1024 * 1024
const COMPARED_FIELDS = ["title", "deal_label", "description", "terms", "starts_at", "ends_at"] as const

type ApprovalOutcome = {
  offerId: string
  published: boolean
  imageUploaded: boolean
  problems: string[]
}
const fetcher = <T,>(url: string) => request<T>(url)

const KIND_LABEL: Record<Candidate["candidate_kind"], string> = {
  new: "New offer",
  changed: "Changed offer",
  possibly_expired: "Possibly expired",
}

function text(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function toDateInput(value: unknown): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return ""
  return new Date(value).toISOString().slice(0, 10)
}

function automationReasonCodes(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((code): code is string => typeof code === "string") : []
}

function AutomationExceptionNotice({ candidate }: { candidate: Candidate }) {
  const reasons = automationReasonCodes(candidate.automation_reasons)
  const artworkUrl = storedArtworkUrl(candidate.automation_reasons)
  if (candidate.automation_status !== "exception" || reasons.length === 0) return null
  return (
    <section
      aria-labelledby="automation-exception-heading"
      className="flex flex-col gap-2 rounded-md border border-border bg-muted p-3"
    >
      <h3 id="automation-exception-heading" className="flex items-center gap-2 text-sm font-medium text-foreground">
        <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
        Not published automatically
      </h3>
      <p className="text-sm text-muted-foreground">
        {reasons.length === 1 ? "1 requirement outstanding:" : `${reasons.length} requirements outstanding:`}
      </p>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-foreground">
        {reasons.map((code) => (
          <li key={code}>{describeAutomationReason(code)}</li>
        ))}
      </ul>
      {artworkUrl ? (
        <figure className="flex flex-col gap-1">
          {/* eslint-disable-next-line @next/next/no-img-element -- stored automation artwork on the app's own storage */}
          <img
            src={artworkUrl}
            alt={`Generated promotional artwork for ${candidate.extracted?.title ?? "this offer"}`}
            className="aspect-video w-full max-w-sm rounded-md border border-border object-cover"
          />
          <figcaption className="text-xs text-muted-foreground">Artwork prepared automatically</figcaption>
        </figure>
      ) : null}
      {candidate.automation_checked_at ? (
        <p className="text-xs text-muted-foreground">
          Checked {new Date(candidate.automation_checked_at).toLocaleString("en-GB")}
        </p>
      ) : null}
    </section>
  )
}

function formatDay(value: string | null): string {
  if (!value) return "Not stated"
  return new Date(`${value}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" })
}

function DateReadinessPanel({ candidate }: { candidate: Candidate }) {
  const x = candidate.extracted
  const assessment = assessDates(x as DateFields, new Date())
  const termsUrl = typeof x.terms_source_url === "string" && /^https:\/\//.test(x.terms_source_url) ? x.terms_source_url : null
  const verifiedAt = typeof x.previous_verified_at === "string" ? x.previous_verified_at : null
  const ok = assessment.blockers.length === 0
  const rows: [string, React.ReactNode][] = [
    ["Start date", assessment.startsOn ? formatDay(assessment.startsOn) : "Not stated by the source"],
    ["Expiry date", formatDay(assessment.endsOn)],
    ["Status", DATE_STATUS_LABEL[assessment.status]],
    [
      "Terms source",
      termsUrl ? (
        <a href={termsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 break-all underline underline-offset-4">
          {termsUrl}
          <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      ) : (
        "No terms page was read for this offer"
      ),
    ],
    ["Last verified", verifiedAt ? new Date(verifiedAt).toLocaleString("en-GB", { timeZone: "Europe/London" }) : "Not verified before"],
  ]
  return (
    <section aria-labelledby="dates-heading" className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
      <h3 id="dates-heading" className="flex items-center gap-2 font-medium text-foreground">
        {ok ? <Check className="size-4 text-primary" aria-hidden="true" /> : <AlertCircle className="size-4" aria-hidden="true" />}
        Dates and terms
      </h3>
      <dl className="flex flex-col gap-1">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
            <dt className="w-28 shrink-0 text-muted-foreground">{label}</dt>
            <dd className="text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {assessment.previousEndsOn ? (
        <p className="leading-relaxed text-foreground">
          Previously verified expiry: {formatDay(assessment.previousEndsOn)}.{" "}
          {assessment.endsOn ? "The latest scan found a different date." : "The latest scan did not find it, so it is kept below until you confirm or change it."}
        </p>
      ) : null}
      {ok ? null : (
        <>
          <p className="text-muted-foreground">Held back from automatic publication until resolved:</p>
          <ul className="flex list-disc flex-col gap-1 pl-5 leading-relaxed text-foreground">
            {assessment.blockers.map((code) => (
              <li key={code}>{describeAutomationReason(code)}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function evidenceText(value: unknown): string | null {
  if (typeof value === "string") return value
  if (value && typeof value === "object" && "quote" in value && typeof (value as { quote: unknown }).quote === "string") {
    return (value as { quote: string }).quote
  }
  return null
}

const FIELD_LABELS: Record<string, string> = {
  title: "Title",
  deal_label: "Deal label",
  description: "Description",
  terms: "Terms",
  starts_at: "Starts",
  ends_at: "Ends",
  redemption_method: "Redemption",
  destination_url: "Link",
  voucher_code: "Voucher code",
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null
  return (
    <p id={id} className="text-sm text-destructive">
      {message}
    </p>
  )
}

function ReviewDialog({ candidateId, onClose, onReviewed }: { candidateId: string; onClose: () => void; onReviewed: () => void }) {
  const { data, error, isLoading } = useSWR<CandidateDetail>(`/api/admin/national/automation/candidates/${candidateId}`, fetcher)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        {isLoading ? (
          <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Loading candidate
          </div>
        ) : error || !data ? (
          <div className="flex flex-col gap-2 py-8">
            <DialogTitle>Could not load candidate</DialogTitle>
            <p className="text-sm text-muted-foreground">{error?.message ?? "Try again."}</p>
            <DbDiagnosticDetails diagnostic={(error as ApiError | undefined)?.diagnostic} />
          </div>
        ) : (
          <ReviewForm detail={data} onDone={onReviewed} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ReviewForm({ detail, onDone }: { detail: CandidateDetail; onDone: () => void }) {
  const { candidate, related_offers: related, image_options: images } = detail
  const x = candidate.extracted
  // One key per review attempt: retries after a network failure reuse it, so the action is never applied twice.
  const [reviewKey] = useState(() => crypto.randomUUID())
  const [title, setTitle] = useState(text(x.title))
  const [dealLabel, setDealLabel] = useState(text(x.deal_label))
  const [description, setDescription] = useState(text(x.description))
  const [terms, setTerms] = useState(text(x.terms))
  // Candidates store date-only `starts_on`/`ends_on`. A previously verified expiry is kept when the latest scan
  // omitted it, so approving never clears it unless the reviewer does.
  const [startsAt, setStartsAt] = useState(toDateInput(x.starts_on ?? x.starts_at))
  const [endsAt, setEndsAt] = useState(toDateInput(x.ends_on ?? x.previous_ends_on ?? x.ends_at))
  const initialMethod = ["link", "code", "link_and_code"].includes(text(x.redemption_method)) ? text(x.redemption_method) : "link"
  const [method, setMethod] = useState(initialMethod)
  // Extraction stores the link as `redemption_url`. Like automatic publication, a link offer without its own link
  // redeems on the official source page.
  const needsLink = initialMethod === "link" || initialMethod === "link_and_code"
  const sourcePageUrl = candidate.source?.url && /^https:\/\//i.test(candidate.source.url) ? candidate.source.url : ""
  const initialDestinationUrl = text(x.redemption_url) || text(x.destination_url) || (needsLink ? sourcePageUrl : "")
  const [destinationUrl, setDestinationUrl] = useState(initialDestinationUrl)
  const [voucherCode, setVoucherCode] = useState(text(x.voucher_code))
  const [includeDestination, setIncludeDestination] = useState(Boolean(initialDestinationUrl || text(x.voucher_code)))
  const [replaceDestination, setReplaceDestination] = useState(false)
  const preparedArtwork = storedArtworkUrl(candidate.automation_reasons)
  const [image, setImage] = useState<string>(preparedArtwork && images.includes(preparedArtwork) ? preparedArtwork : "none")
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [note, setNote] = useState("")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState<"approve" | "publish" | "reject" | "resolve" | null>(null)
  const [outcome, setOutcome] = useState<ApprovalOutcome | null>(null)
  const [liveConflict, setLiveConflict] = useState(false)

  const liveMatch =
    related.find((offer) => offer.id === candidate.matched_offer_id && offer.status !== "draft") ??
    (liveConflict ? related.find((offer) => offer.status !== "draft") ?? null : null)

  const evidence = Object.entries(candidate.evidence ?? {})
    .map(([field, value]) => [field, evidenceText(value)] as const)
    .filter((entry): entry is readonly [string, string] => Boolean(entry[1]))

  function chooseFile(file: File | null) {
    if (file && file.size > MAX_IMAGE_BYTES) {
      setErrors((prev) => ({ ...prev, image: "Images must be 4 MB or smaller." }))
      setImageFile(null)
      return
    }
    setErrors(({ image: _removed, ...rest }) => rest)
    setImageFile(file)
  }

  async function uploadImage(offerId: string): Promise<string | null> {
    if (!imageFile) return null
    const form = new FormData()
    form.append("file", imageFile)
    form.append("treatment", "artwork")
    try {
      await request(`/api/admin/national/brands/${candidate.brand_id}/offers/${offerId}/image`, { method: "POST", body: form })
      return null
    } catch (err) {
      return `Image not uploaded: ${(err as ApiError).message}`
    }
  }

  async function publish(offerId: string): Promise<string[]> {
    try {
      await request(`/api/admin/national/brands/${candidate.brand_id}/offers/${offerId}/publication`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "publish" }),
      })
      return []
    } catch (err) {
      const apiError = err as ApiError
      const missing = apiError.readiness?.checks.filter((check) => !check.ok).map((check) => check.reason ?? check.label) ?? []
      return missing.length > 0 ? missing.map((reason) => `Not published: ${reason}`) : [`Not published: ${apiError.message}`]
    }
  }

  async function approve(event: FormEvent) {
    event.preventDefault()
    await approveFlow(false)
  }

  async function approveFlow(andPublish: boolean) {
    setBusy(andPublish ? "publish" : "approve")
    setErrors({})
    setFormError(null)
    try {
      const approved = await request<{ offer_id: string | null }>(`/api/admin/national/automation/candidates/${candidate.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          review_key: reviewKey,
          expected_content_hash: candidate.content_hash,
          offer: {
            title,
            deal_label: dealLabel || null,
            description: description || null,
            terms: terms || null,
            starts_at: startsAt ? londonInstant(startsAt, "00:00:00") : null,
            ends_at: endsAt ? londonInstant(endsAt, "23:59:59") : null,
            redemption_method: method,
            offer_image_url: imageFile || image === "none" ? null : image,
          },
          destination: includeDestination
            ? { destination_url: destinationUrl || null, voucher_code: voucherCode || null, tracking_reference: null }
            : null,
          replace_destination: replaceDestination,
          note: note || null,
        }),
      })
      const offerId = approved.offer_id
      if (!offerId) {
        onDone()
        return
      }
      // The draft is already saved at this point; later steps report problems instead of undoing it.
      const problems: string[] = []
      const imageProblem = await uploadImage(offerId)
      if (imageProblem) problems.push(imageProblem)
      const publishProblems = andPublish ? await publish(offerId) : []
      problems.push(...publishProblems)
      setOutcome({
        offerId,
        published: andPublish && publishProblems.length === 0,
        imageUploaded: Boolean(imageFile) && !imageProblem,
        problems,
      })
    } catch (err) {
      const apiError = err as ApiError
      if (apiError.result === "offer_not_draft") setLiveConflict(true)
      setErrors(apiError.errors ?? {})
      setFormError(apiError.message)
    } finally {
      setBusy(null)
    }
  }

  async function reject(resolution?: "kept_live" | "updated_manually") {
    setBusy(resolution ? "resolve" : "reject")
    setFormError(null)
    try {
      await request(`/api/admin/national/automation/candidates/${candidate.id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ review_key: reviewKey, note: note || null, ...(resolution ? { resolution } : {}) }),
      })
      onDone()
    } catch (err) {
      setFormError((err as ApiError).message)
    } finally {
      setBusy(null)
    }
  }

  const editorHref = (offerId: string) => `/admin/national/brands/${candidate.brand_id}/offers/${offerId}`

  if (outcome) {
    return (
      <div className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>{outcome.published ? "Approved and published" : "Saved as a draft offer"}</DialogTitle>
          <DialogDescription>
            {outcome.published
              ? "The offer passed the publication checks and is now live."
              : "The candidate is approved. The offer stays a draft until it passes the publication checks."}
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2 text-sm">
          <li className="flex items-center gap-2 text-foreground">
            <Check className="size-4 text-primary" aria-hidden="true" />
            Draft offer saved
          </li>
          {outcome.imageUploaded ? (
            <li className="flex items-center gap-2 text-foreground">
              <Check className="size-4 text-primary" aria-hidden="true" />
              Image uploaded
            </li>
          ) : null}
          {outcome.published ? (
            <li className="flex items-center gap-2 text-foreground">
              <Check className="size-4 text-primary" aria-hidden="true" />
              Published after passing readiness checks
            </li>
          ) : null}
          {outcome.problems.map((problem) => (
            <li key={problem} className="flex items-start gap-2 text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {problem}
            </li>
          ))}
        </ul>
        <DialogFooter className="gap-2">
          <Button asChild variant="outline">
            <a href={editorHref(outcome.offerId)}>Open in offer editor</a>
          </Button>
          <Button type="button" onClick={onDone}>
            Back to queue
          </Button>
        </DialogFooter>
      </div>
    )
  }

  const err = (key: string) => errors[key]
  const differences = liveMatch
    ? COMPARED_FIELDS.map((field) => {
        const live = text(liveMatch[field as keyof RelatedOffer])
        const found = text(field === "starts_at" ? x.starts_on ?? x.starts_at : field === "ends_at" ? x.ends_on ?? x.ends_at : x[field])
        const normalise = (v: string) => (field.endsWith("_at") ? toDateInput(v) : v.trim())
        return { field, live, found, changed: normalise(live) !== normalise(found) }
      }).filter((row) => row.changed)
    : []

  return (
    <form onSubmit={approve} className="flex flex-col gap-6" noValidate>
      <DialogHeader>
        <DialogTitle className="text-pretty">Review candidate for {candidate.brand?.name ?? "unknown brand"}</DialogTitle>
        <DialogDescription>
          Approving saves a draft offer only. Nothing is published until it passes the normal publication checks.
        </DialogDescription>
      </DialogHeader>

      <AutomationExceptionNotice candidate={candidate} />

      <DateReadinessPanel candidate={candidate} />

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant={candidate.candidate_kind === "new" ? "default" : "secondary"}>{KIND_LABEL[candidate.candidate_kind]}</Badge>
        {candidate.source ? (
          <a
            href={candidate.source.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-muted-foreground underline-offset-4 hover:underline"
          >
            {candidate.source.label ?? new URL(candidate.source.url).hostname}
            <ExternalLink className="size-3.5" aria-hidden="true" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        ) : null}
      </div>

      {related.length > 0 ? (
        <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
          <p className="font-medium text-foreground">Matching offers</p>
          <ul className="mt-1 flex flex-col gap-1 text-muted-foreground">
            {related.map((offer) => (
              <li key={offer.id}>
                {offer.title} &middot; {offer.status} &middot; {offer.origin === "manual" ? "entered manually (will not be changed)" : "automation"}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {liveMatch ? (
        <section
          aria-labelledby="live-heading"
          className="flex flex-col gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm"
        >
          <h3 id="live-heading" className="font-medium text-foreground">
            This offer is already {liveMatch.status}
          </h3>
          <p className="text-pretty leading-relaxed text-muted-foreground">
            Automation never changes a live offer. Compare what was found with what is live, then choose how to resolve it.
            Either choice closes this candidate, and the same page content will not be proposed again.
          </p>
          {differences.length === 0 ? (
            <p className="text-muted-foreground">No differences in title, deal, description, terms or dates.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Field</TableHead>
                  <TableHead>Live now</TableHead>
                  <TableHead>Found on page</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {differences.map((row) => (
                  <TableRow key={row.field}>
                    <TableCell className="font-medium">{FIELD_LABELS[row.field] ?? row.field}</TableCell>
                    <TableCell className="max-w-48 whitespace-normal text-muted-foreground">{row.live || "Empty"}</TableCell>
                    <TableCell className="max-w-48 whitespace-normal">{row.found || "Empty"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <a href={editorHref(liveMatch.id)} target="_blank" rel="noopener noreferrer">
                Open live offer
                <ExternalLink className="size-3.5" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => reject("kept_live")} disabled={busy !== null}>
              {busy === "resolve" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
              Keep live offer unchanged
            </Button>
            <Button type="button" size="sm" onClick={() => reject("updated_manually")} disabled={busy !== null}>
              I updated the live offer
            </Button>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="evidence-heading" className="flex flex-col gap-2">
        <h3 id="evidence-heading" className="text-sm font-medium text-foreground">
          Evidence from the page
        </h3>
        {evidence.length === 0 ? (
          <p className="text-sm text-muted-foreground">No quoted evidence was stored for this candidate.</p>
        ) : (
          <dl className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
            {evidence.map(([field, quote]) => (
              <div key={field} className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                <dt className="w-28 shrink-0 text-muted-foreground">{FIELD_LABELS[field] ?? field}</dt>
                <dd className="text-pretty leading-relaxed text-foreground">&ldquo;{quote}&rdquo;</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="c-title">Title</Label>
          <Input id="c-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required aria-invalid={Boolean(err("offer.title"))} aria-describedby="c-title-error" />
          <FieldError id="c-title-error" message={err("offer.title")} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="c-deal">Deal label</Label>
          <Input id="c-deal" value={dealLabel} onChange={(e) => setDealLabel(e.target.value)} maxLength={120} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="c-method">Redemption</Label>
          <Select value={method} onValueChange={setMethod}>
            <SelectTrigger id="c-method">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="link">Link</SelectItem>
              <SelectItem value="code">Voucher code</SelectItem>
              <SelectItem value="link_and_code">Link and code</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="c-desc">Description</Label>
          <Textarea id="c-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={3} />
        </div>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="c-terms">Terms</Label>
          <Textarea id="c-terms" value={terms} onChange={(e) => setTerms(e.target.value)} maxLength={5000} rows={3} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="c-start">Starts</Label>
          <Input id="c-start" type="date" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="c-end">Ends</Label>
          <Input id="c-end" type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} aria-invalid={Boolean(err("offer.ends_at"))} aria-describedby="c-end-error" />
          <FieldError id="c-end-error" message={err("offer.ends_at")} />
        </div>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="c-image">Image</Label>
          <Select value={image} onValueChange={setImage} disabled={Boolean(imageFile)}>
            <SelectTrigger id="c-image">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No image (add one before publishing)</SelectItem>
              {images.map((url) => (
                <SelectItem key={url} value={url}>
                  {url === preparedArtwork ? `Prepared artwork (${url.split("/").pop()})` : url.split("/").pop()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground">Choose an image this brand already uses, or upload a new one below.</p>
        </div>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="c-upload">Upload promotional artwork (optional)</Label>
          <Input
            id="c-upload"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => chooseFile(e.target.files?.[0] ?? null)}
            aria-invalid={Boolean(err("image"))}
            aria-describedby="c-upload-help c-upload-error"
          />
          <p id="c-upload-help" className="text-sm text-muted-foreground">
            JPEG, PNG or WebP up to 4 MB. It is processed and stored after the draft is saved. Crop photographs in the offer editor.
          </p>
          <FieldError id="c-upload-error" message={err("image")} />
        </div>
      </div>

      <fieldset className="flex flex-col gap-4 rounded-md border border-border p-4">
        <legend className="px-1 text-sm font-medium text-foreground">Redemption details</legend>
        <div className="flex items-center gap-2">
          <Checkbox id="c-include-dest" checked={includeDestination} onCheckedChange={(v) => setIncludeDestination(v === true)} />
          <Label htmlFor="c-include-dest">Save a link or code with this offer</Label>
        </div>
        {includeDestination ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="c-url">Link (https)</Label>
              <Input id="c-url" type="url" value={destinationUrl} onChange={(e) => setDestinationUrl(e.target.value)} aria-invalid={Boolean(err("destination.destination_url"))} aria-describedby="c-url-error" />
              <FieldError id="c-url-error" message={err("destination.destination_url")} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="c-code">Voucher code</Label>
              <Input id="c-code" value={voucherCode} onChange={(e) => setVoucherCode(e.target.value)} maxLength={100} aria-invalid={Boolean(err("destination.voucher_code"))} aria-describedby="c-code-error" />
              <FieldError id="c-code-error" message={err("destination.voucher_code")} />
            </div>
            <div className="flex items-center gap-2 sm:col-span-2">
              <Checkbox id="c-replace" checked={replaceDestination} onCheckedChange={(v) => setReplaceDestination(v === true)} />
              <Label htmlFor="c-replace">Replace existing redemption details if this offer already has them</Label>
            </div>
          </div>
        ) : null}
      </fieldset>

      <div className="flex flex-col gap-2">
        <Label htmlFor="c-note">Review note (optional)</Label>
        <Textarea id="c-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} />
      </div>

      {formError ? (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {formError}
        </div>
      ) : null}

      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={() => reject()} disabled={busy !== null}>
          {busy === "reject" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <X className="size-4" aria-hidden="true" />}
          Reject
        </Button>
        {liveMatch ? null : (
          <>
            <Button type="submit" variant="outline" disabled={busy !== null}>
              {busy === "approve" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Check className="size-4" aria-hidden="true" />}
              Approve as draft
            </Button>
            <Button type="button" onClick={() => approveFlow(true)} disabled={busy !== null}>
              {busy === "publish" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Check className="size-4" aria-hidden="true" />}
              Approve and publish
            </Button>
          </>
        )}
      </DialogFooter>
    </form>
  )
}

function CandidateActions({
  candidate,
  onReview,
  onFinished,
}: {
  candidate: Candidate
  onReview: (id: string) => void
  onFinished: () => void
}) {
  if (candidate.review_status === "pending") {
    return (
      <div className="flex items-center justify-end gap-2">
        <ReprocessAction candidateId={candidate.id} mode="pending" onFinished={onFinished} />
        <Button size="sm" variant="outline" onClick={() => onReview(candidate.id)}>
          Review
        </Button>
      </div>
    )
  }
  if (candidate.review_status === "rejected") {
    return (
      <div className="flex items-center justify-end">
        <ReprocessAction candidateId={candidate.id} mode="rejected" onFinished={onFinished} />
      </div>
    )
  }
  return null
}

export function ApprovalQueue() {
  const [status, setStatus] = useState("pending")
  const [reviewing, setReviewing] = useState<string | null>(null)
  const { data, error, isLoading, mutate } = useSWR<{ candidates: Candidate[] }>(
    `/api/admin/national/automation/candidates?status=${status}`,
    fetcher,
  )
  const candidates = data?.candidates ?? []

  return (
    <div className="flex flex-col">
      <PageHeader
        title="Approval Queue"
        description="Offers found by automation wait here. Every approval creates a draft; nothing goes live from this page."
        actions={
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-40" aria-label="Filter by review status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="approved">Approved</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
              <SelectItem value="superseded">Superseded</SelectItem>
            </SelectContent>
          </Select>
        }
      />
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground" role="status">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              Loading candidates
            </div>
          ) : error ? (
            <p className="p-6 text-sm text-destructive" role="alert">
              {(error as ApiError).message}
            </p>
          ) : candidates.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">No {status} candidates.</p>
          ) : (
            <>
            <ul className="flex flex-col divide-y divide-border md:hidden" aria-label="Candidates">
              {candidates.map((c) => (
                <li key={c.id} className="flex flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className="font-medium text-foreground">{c.brand?.name ?? c.brand_id}</span>
                      <span className="text-pretty text-sm leading-relaxed text-foreground">
                        {text(c.extracted.title) || "Untitled"}
                      </span>
                    </div>
                    <Badge
                      className="shrink-0"
                      variant={c.candidate_kind === "new" ? "default" : "secondary"}
                    >
                      {KIND_LABEL[c.candidate_kind]}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-muted-foreground">
                      Found {new Date(c.created_at).toLocaleDateString("en-GB")}
                    </span>
                    <CandidateActions candidate={c} onReview={setReviewing} onFinished={() => mutate()} />
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Brand</TableHead>
                  <TableHead>Offer</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Found</TableHead>
                  <TableHead className="text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {candidates.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{c.brand?.name ?? c.brand_id}</TableCell>
                    <TableCell className="max-w-xs truncate">{text(c.extracted.title) || "Untitled"}</TableCell>
                    <TableCell>
                      <Badge variant={c.candidate_kind === "new" ? "default" : "secondary"}>{KIND_LABEL[c.candidate_kind]}</Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{new Date(c.created_at).toLocaleDateString("en-GB")}</TableCell>
                    <TableCell className="text-right">
                      <CandidateActions candidate={c} onReview={setReviewing} onFinished={() => mutate()} />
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
      {reviewing ? (
        <ReviewDialog
          candidateId={reviewing}
          onClose={() => setReviewing(null)}
          onReviewed={() => {
            setReviewing(null)
            mutate()
          }}
        />
      ) : null}
    </div>
  )
}
