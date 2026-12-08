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
  brand: { id: string; name: string; slug: string } | null
  source: { id: string; url: string; label: string | null } | null
}
type RelatedOffer = { id: string; title: string; status: string; origin: string }
type CandidateDetail = { candidate: Candidate; related_offers: RelatedOffer[]; image_options: string[] }

class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly result?: string, readonly errors?: Record<string, string>) {
    super(message)
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", cache: "no-store", ...init })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.success === false) throw new ApiError(body.message ?? "Request failed", res.status, body.result, body.errors)
  return body as T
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
  const [startsAt, setStartsAt] = useState(toDateInput(x.starts_at))
  const [endsAt, setEndsAt] = useState(toDateInput(x.ends_at))
  const initialMethod = ["link", "code", "link_and_code"].includes(text(x.redemption_method)) ? text(x.redemption_method) : "link"
  const [method, setMethod] = useState(initialMethod)
  const [destinationUrl, setDestinationUrl] = useState(text(x.destination_url))
  const [voucherCode, setVoucherCode] = useState(text(x.voucher_code))
  const [includeDestination, setIncludeDestination] = useState(Boolean(text(x.destination_url) || text(x.voucher_code)))
  const [replaceDestination, setReplaceDestination] = useState(false)
  const [image, setImage] = useState<string>("none")
  const [note, setNote] = useState("")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null)

  const evidence = Object.entries(candidate.evidence ?? {})
    .map(([field, value]) => [field, evidenceText(value)] as const)
    .filter((entry): entry is readonly [string, string] => Boolean(entry[1]))

  async function approve(event: FormEvent) {
    event.preventDefault()
    setBusy("approve")
    setErrors({})
    setFormError(null)
    try {
      await request(`/api/admin/national/automation/candidates/${candidate.id}/approve`, {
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
            starts_at: startsAt ? new Date(`${startsAt}T00:00:00Z`).toISOString() : null,
            ends_at: endsAt ? new Date(`${endsAt}T23:59:59Z`).toISOString() : null,
            redemption_method: method,
            offer_image_url: image === "none" ? null : image,
          },
          destination: includeDestination
            ? { destination_url: destinationUrl || null, voucher_code: voucherCode || null, tracking_reference: null }
            : null,
          replace_destination: replaceDestination,
          note: note || null,
        }),
      })
      onDone()
    } catch (err) {
      const apiError = err as ApiError
      setErrors(apiError.errors ?? {})
      setFormError(apiError.message)
    } finally {
      setBusy(null)
    }
  }

  async function reject() {
    setBusy("reject")
    setFormError(null)
    try {
      await request(`/api/admin/national/automation/candidates/${candidate.id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ review_key: reviewKey, note: note || null }),
      })
      onDone()
    } catch (err) {
      setFormError((err as ApiError).message)
    } finally {
      setBusy(null)
    }
  }

  const err = (key: string) => errors[key]
  return (
    <form onSubmit={approve} className="flex flex-col gap-6" noValidate>
      <DialogHeader>
        <DialogTitle className="text-pretty">Review candidate for {candidate.brand?.name ?? "unknown brand"}</DialogTitle>
        <DialogDescription>
          Approving saves a draft offer only. Nothing is published until it passes the normal publication checks.
        </DialogDescription>
      </DialogHeader>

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
          <Select value={image} onValueChange={setImage}>
            <SelectTrigger id="c-image">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No image (add one before publishing)</SelectItem>
              {images.map((url) => (
                <SelectItem key={url} value={url}>
                  {url.split("/").pop()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground">Only images this brand already uses can be chosen here.</p>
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
        <Button type="button" variant="outline" onClick={reject} disabled={busy !== null}>
          {busy === "reject" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <X className="size-4" aria-hidden="true" />}
          Reject
        </Button>
        <Button type="submit" disabled={busy !== null}>
          {busy === "approve" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Check className="size-4" aria-hidden="true" />}
          Approve as draft
        </Button>
      </DialogFooter>
    </form>
  )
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
                      {c.review_status === "pending" ? (
                        <Button size="sm" variant="outline" onClick={() => setReviewing(c.id)}>
                          Review
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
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
