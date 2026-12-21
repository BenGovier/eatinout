"use client"

import { useId, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import useSWR, { useSWRConfig } from "swr"
import { toast } from "react-toastify"
import {
  AlertTriangle,
  ExternalLink,
  Link2,
  Link2Off,
  Loader2,
  Mail,
  Phone,
  MapPin,
  Search,
  ShieldCheck,
  ShieldQuestion,
  Ticket,
  UserRound,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { LinkCustomerDialog } from "@/components/admin/support/link-customer-dialog"
import { MembershipBadge } from "@/components/admin/support/membership"
import { StatusBadge } from "@/components/admin/support/status-badge"
import {
  describeError,
  supportFetch,
  SupportRequestError,
  type CustomerCandidate,
  type CustomerPanelData,
  type CustomerProfile,
} from "@/lib/support/client"
import { formatDate, formatRelative } from "@/lib/support/format"
import { LINK_NOTE_MAX, LINK_NOTE_MIN, isMeaningfulNote } from "@/lib/support/linking"
import { cn } from "@/lib/utils"

export function customerPanelKey(conversationId: string) {
  return `/api/admin/support/conversations/${conversationId}/customer`
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t px-4 py-4" aria-label={title}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  )
}

function LinkStatus({ link }: { link: NonNullable<CustomerPanelData["link"]> }) {
  const byline = [link.linkedBy?.name, link.linkedAt ? formatDate(link.linkedAt) : null].filter(Boolean).join(" · ")

  if (link.identityVerified) {
    return (
      <div className="flex flex-col gap-1 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
        <span className="flex items-center gap-1.5 font-medium text-primary">
          <ShieldCheck className="h-4 w-4" aria-hidden /> Identity verified
        </span>
        <span className="leading-relaxed text-muted-foreground">
          {link.methodLabel}
          {byline && ` · ${byline}`}
        </span>
        {link.note && <q className="leading-relaxed">{link.note}</q>}
      </div>
    )
  }

  if (link.source === "auto_verified") {
    return (
      <div className="flex flex-col gap-1 rounded-md border bg-muted/40 p-3 text-sm">
        <span className="flex items-center gap-1.5 font-medium">
          <Mail className="h-4 w-4" aria-hidden /> Linked by authenticated email
        </span>
        <span className="leading-relaxed text-muted-foreground">
          The sender passed email authentication and matches this account. That confirms the mailbox, not the person —
          verify identity before disclosing or changing account details.
        </span>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-1 rounded-md border border-dashed border-destructive/40 p-3 text-sm">
      <span className="flex items-center gap-1.5 font-medium text-destructive">
        <ShieldQuestion className="h-4 w-4" aria-hidden /> Verification not recorded
      </span>
      <span className="leading-relaxed text-muted-foreground">
        {"Don't disclose or change account details until identity is verified."}
        {byline && ` Linked by ${byline}.`}
      </span>
      {link.note && <q className="leading-relaxed">{link.note}</q>}
    </div>
  )
}

function renewalLine(customer: CustomerProfile) {
  if (customer.isTrialing && customer.trialEnd) return { label: "Trial ends", value: formatDate(customer.trialEnd) }
  if (customer.currentPeriodEnd)
    return { label: customer.cancelAtPeriodEnd ? "Ends" : "Renews", value: formatDate(customer.currentPeriodEnd) }
  return null
}

function CustomerDetails({ customer }: { customer: CustomerProfile }) {
  const renewal = renewalLine(customer)
  return (
    <>
      <Section title="Contact">
        <ul className="flex flex-col gap-1.5 text-sm">
          <li className="flex items-center gap-2">
            <Mail className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 truncate">{customer.email ?? "No email"}</span>
            {customer.email && (
              <Badge variant="outline" className="ml-auto shrink-0 font-normal">
                {customer.emailVerified ? "Verified" : "Unverified"}
              </Badge>
            )}
          </li>
          <li className="flex items-center gap-2">
            <Phone className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className={cn(!customer.mobile && "text-muted-foreground")}>{customer.mobile ?? "No mobile"}</span>
          </li>
          <li className="flex items-center gap-2">
            <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className={cn(!customer.postcode && "text-muted-foreground")}>{customer.postcode ?? "No postcode"}</span>
          </li>
        </ul>
      </Section>

      <Section title="Membership" action={<MembershipBadge customer={customer} />}>
        <dl className="flex flex-col gap-1.5">
          {customer.trialStart && <Field label="Trial started">{formatDate(customer.trialStart)}</Field>}
          {renewal && <Field label={renewal.label}>{renewal.value}</Field>}
          <Field label="Registered">{customer.memberSince ? formatDate(customer.memberSince) : "Unknown"}</Field>
        </dl>
      </Section>
    </>
  )
}

function Redemptions({ redemptions }: { redemptions: NonNullable<CustomerPanelData["redemptions"]> }) {
  return (
    <Section title="Offer redemptions" action={<span className="text-sm font-semibold tabular-nums">{redemptions.total}</span>}>
      {redemptions.recent.length === 0 ? (
        <p className="text-sm text-muted-foreground">No redemptions yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {redemptions.recent.map((item) => {
            const when = item.updated_at ?? item.created_at
            return (
              <li key={item.id} className="flex items-start gap-2 text-sm">
                <Ticket className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{item.offer_title ?? "Offer"}</span>
                  <span className="truncate text-xs text-muted-foreground">{item.restaurant_name ?? "Unknown restaurant"}</span>
                </span>
                {when && (
                  <time dateTime={when} className="shrink-0 text-xs text-muted-foreground">
                    {formatDate(when)}
                  </time>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

function History({ history }: { history: CustomerPanelData["history"] }) {
  return (
    <Section title="Support history">
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">No other conversations.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {history.map((item) => (
            <li key={item.id}>
              <Link
                href={`/admin/support?c=${item.id}`}
                scroll={false}
                className="-mx-2 flex flex-col gap-0.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
              >
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{item.subject.trim() || "(no subject)"}</span>
                  <StatusBadge status={item.status} />
                </span>
                <span className="text-xs text-muted-foreground">
                  {item.referenceCode} · {formatRelative(item.lastMessageAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

function UnlinkDialog({
  open,
  onOpenChange,
  conversationId,
  customer,
  onSaved,
  onConflict,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  conversationId: string
  customer: CustomerProfile
  onSaved: (panel: CustomerPanelData) => Promise<void>
  onConflict: () => Promise<void>
}) {
  const noteId = useId()
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const valid = isMeaningfulNote(note)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!valid || saving) return
    setSaving(true)
    setError(null)
    try {
      const panel = await supportFetch<CustomerPanelData>(customerPanelKey(conversationId), {
        method: "DELETE",
        body: JSON.stringify({ expectedUserId: customer.id, note: note.trim() }),
      })
      await onSaved(panel)
      setNote("")
      onOpenChange(false)
    } catch (saveError) {
      setError(describeError(saveError))
      if (saveError instanceof SupportRequestError && saveError.code === "link_conflict") await onConflict()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Unlink {customer.name}?</DialogTitle>
          <DialogDescription className="leading-relaxed">
            The conversation stays in the inbox. The customer account is not changed. This is recorded in the activity log.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label htmlFor={noteId} className="text-sm font-medium">
            Reason
          </label>
          <Textarea
            id={noteId}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={LINK_NOTE_MAX}
            rows={3}
            placeholder="e.g. Sender confirmed this is a different person sharing the address."
            className="text-sm leading-relaxed"
          />
          {!valid && (
            <span className="text-xs text-muted-foreground">
              {`Explain why in a sentence (at least ${LINK_NOTE_MIN} characters)`}
            </span>
          )}
          {error && (
            <p role="alert" className="text-sm leading-relaxed text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={!valid || saving}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}
              Unlink
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function CustomerCrmPanel({ conversationId }: { conversationId: string }) {
  const key = customerPanelKey(conversationId)
  const { mutate: globalMutate } = useSWRConfig()
  const panel = useSWR<CustomerPanelData>(key, supportFetch)
  const [linkOpen, setLinkOpen] = useState(false)
  const [unlinkOpen, setUnlinkOpen] = useState(false)
  const [candidate, setCandidate] = useState<CustomerCandidate | null>(null)

  async function refreshConversation() {
    await globalMutate(
      (cacheKey) => typeof cacheKey === "string" && cacheKey.startsWith(`/api/admin/support/conversations/${conversationId}`),
    )
  }

  async function onSaved(next: CustomerPanelData) {
    await panel.mutate(next, { revalidate: false })
    toast.success(next.customer ? "Customer linked." : "Customer unlinked.")
    await refreshConversation()
  }

  async function onConflict() {
    await panel.mutate()
    await refreshConversation()
  }

  function openLink(initial: CustomerCandidate | null) {
    setCandidate(initial)
    setLinkOpen(true)
  }

  if (panel.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading customer" />
      </div>
    )
  }
  if (panel.error || !panel.data) {
    return (
      <p role="alert" className="m-4 rounded-md border p-3 text-sm text-destructive">
        {describeError(panel.error)}
      </p>
    )
  }

  const data = panel.data
  const customer = data.customer
  const canMutate = data.linkingAvailable

  return (
    <div className="flex flex-col">
      {customer && data.link ? (
        <>
          <div className="flex flex-col gap-3 px-4 py-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold">
                {customer.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                <h2 className="truncate text-base font-semibold">{customer.name}</h2>
                <span className="truncate text-sm text-muted-foreground">{customer.email}</span>
              </div>
            </div>
            <LinkStatus link={data.link} />
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" className="flex-1">
                <Link href={`/admin/users/${encodeURIComponent(customer.id)}`}>
                  <ExternalLink className="mr-1.5 h-4 w-4" aria-hidden /> View Customer Record
                </Link>
              </Button>
              <Button size="sm" variant="outline" disabled={!canMutate} onClick={() => openLink(null)}>
                <Search className="mr-1.5 h-4 w-4" aria-hidden /> Change
              </Button>
              <Button size="sm" variant="outline" disabled={!canMutate} onClick={() => setUnlinkOpen(true)}>
                <Link2Off className="mr-1.5 h-4 w-4" aria-hidden /> Unlink
              </Button>
            </div>
          </div>
          <CustomerDetails customer={customer} />
          {data.redemptions && <Redemptions redemptions={data.redemptions} />}
        </>
      ) : (
        <div className="flex flex-col gap-3 px-4 py-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted">
              <UserRound className="h-5 w-5 text-muted-foreground" aria-hidden />
            </span>
            <div className="flex flex-col">
              <h2 className="text-base font-semibold">No linked customer</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {data.state === "linked_account_deleted"
                  ? "The previously linked account has been deleted."
                  : "Accounts link automatically only when an authenticated sender matches exactly one customer."}
              </p>
            </div>
          </div>
          <Button size="sm" variant="outline" disabled={!canMutate} onClick={() => openLink(null)}>
            <Search className="mr-1.5 h-4 w-4" aria-hidden /> Find customer
          </Button>
        </div>
      )}

      {!canMutate && (
        <p className="mx-4 mb-4 flex items-start gap-2 rounded-md bg-muted p-3 text-xs leading-relaxed text-muted-foreground">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Linking and unlinking are unavailable until the support CRM migration has been applied.
        </p>
      )}

      {!customer && data.possibleMatches.length > 0 && (
        <Section title="Possible matches">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {data.possibleMatches[0].reason === "duplicate_email"
              ? "Several accounts share this email address. Confirm which person you're speaking to before linking."
              : "This sender's address matches an account, but the sender isn't verified. Not linked."}
          </p>
          <ul className="flex flex-col gap-2">
            {data.possibleMatches.map((match) => (
              <li key={match.id} className="flex items-center gap-3 rounded-md border border-dashed p-2.5 text-sm">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{match.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {match.memberSince ? `Registered ${formatDate(match.memberSince)}` : match.email}
                  </span>
                </span>
                <MembershipBadge customer={match} />
                <Button size="sm" variant="secondary" disabled={!canMutate} onClick={() => openLink(match)}>
                  <Link2 className="mr-1 h-4 w-4" aria-hidden /> Link
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <History history={data.history} />

      {canMutate && (
        <LinkCustomerDialog
          open={linkOpen}
          onOpenChange={setLinkOpen}
          conversationId={conversationId}
          expectedUserId={customer?.id ?? null}
          initialCandidate={candidate}
          onSaved={onSaved}
          onConflict={onConflict}
        />
      )}
      {canMutate && customer && (
        <UnlinkDialog
          open={unlinkOpen}
          onOpenChange={setUnlinkOpen}
          conversationId={conversationId}
          customer={customer}
          onSaved={onSaved}
          onConflict={onConflict}
        />
      )}
    </div>
  )
}
