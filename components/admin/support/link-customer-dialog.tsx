"use client"

import { useEffect, useId, useState, type FormEvent } from "react"
import useSWR from "swr"
import { Loader2, Search, ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Textarea } from "@/components/ui/textarea"
import { MembershipBadge } from "@/components/admin/support/membership"
import {
  describeError,
  supportFetch,
  SupportRequestError,
  type CustomerCandidate,
  type CustomerPanelData,
} from "@/lib/support/client"
import { LINK_METHODS, LINK_NOTE_MAX, LINK_NOTE_MIN, isMeaningfulNote, type LinkMethod } from "@/lib/support/linking"
import { cn } from "@/lib/utils"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  conversationId: string
  /** The customer currently linked, so a concurrent change by another admin is detected. */
  expectedUserId: string | null
  initialCandidate: CustomerCandidate | null
  onSaved: (panel: CustomerPanelData) => Promise<void>
  onConflict: () => Promise<void>
}

export function LinkCustomerDialog({ open, onOpenChange, conversationId, expectedUserId, initialCandidate, onSaved, onConflict }: Props) {
  const noteId = useId()
  const searchId = useId()
  const [searchInput, setSearchInput] = useState("")
  const [term, setTerm] = useState("")
  const [selected, setSelected] = useState<CustomerCandidate | null>(initialCandidate)
  const [method, setMethod] = useState<LinkMethod | "">("")
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setSelected(initialCandidate)
    setSearchInput("")
    setTerm("")
    setMethod("")
    setNote("")
    setError(null)
  }, [open, initialCandidate])

  useEffect(() => {
    const timer = setTimeout(() => setTerm(searchInput.trim()), 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const results = useSWR<{ customers: CustomerCandidate[] }>(
    open && term.length >= 2 ? `/api/admin/support/customers?q=${encodeURIComponent(term)}` : null,
    supportFetch,
    { keepPreviousData: true },
  )

  const noteLength = note.trim().length
  const noteValid = isMeaningfulNote(note)
  const canSubmit = Boolean(selected && method && noteValid && !saving)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit || !selected) return
    setSaving(true)
    setError(null)
    try {
      const panel = await supportFetch<CustomerPanelData>(`/api/admin/support/conversations/${conversationId}/customer`, {
        method: "POST",
        body: JSON.stringify({ userId: selected.id, expectedUserId, method, note: note.trim() }),
      })
      await onSaved(panel)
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
      <DialogContent className="flex max-h-[90dvh] flex-col gap-4 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{expectedUserId ? "Change linked customer" : "Link a customer account"}</DialogTitle>
          <DialogDescription className="leading-relaxed">
            Linking is recorded in the conversation activity with your name, the method and your explanation.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="flex flex-col gap-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Customer</legend>
            {selected ? (
              <div className="flex items-start gap-3 rounded-md border bg-muted/40 p-3 text-sm">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-medium">{selected.name}</span>
                  <span className="truncate text-muted-foreground">{selected.email ?? "No email"}</span>
                  <span className="pt-1">
                    <MembershipBadge customer={selected} />
                  </span>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(null)} disabled={saving}>
                  Change
                </Button>
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <label htmlFor={searchId} className="sr-only">
                    Search customers
                  </label>
                  <Input
                    id={searchId}
                    type="search"
                    autoFocus
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder="Search name, email or mobile"
                    className="pl-8"
                  />
                </div>
                <div className="max-h-56 overflow-y-auto rounded-md border" aria-live="polite">
                  {term.length < 2 ? (
                    <p className="p-3 text-sm text-muted-foreground">Type at least 2 characters.</p>
                  ) : results.isLoading ? (
                    <div className="flex justify-center p-4">
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Searching" />
                    </div>
                  ) : results.error ? (
                    <p role="alert" className="p-3 text-sm text-destructive">
                      {describeError(results.error)}
                    </p>
                  ) : (results.data?.customers.length ?? 0) === 0 ? (
                    <p className="p-3 text-sm text-muted-foreground">No customers found.</p>
                  ) : (
                    <ul>
                      {results.data?.customers.map((customer) => {
                        const linkable = customer.role === "user"
                        return (
                          <li key={customer.id} className="border-b last:border-b-0">
                            <button
                              type="button"
                              disabled={!linkable}
                              onClick={() => setSelected(customer)}
                              className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="truncate font-medium">{customer.name}</span>
                                <span className="truncate text-xs text-muted-foreground">{customer.email}</span>
                              </span>
                              {linkable ? (
                                <MembershipBadge customer={customer} />
                              ) : (
                                <span className="text-xs capitalize text-muted-foreground">{customer.role} account</span>
                              )}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              </>
            )}
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">How did you verify this customer?</legend>
            <RadioGroup value={method} onValueChange={(value) => setMethod(value as LinkMethod)} className="gap-2">
              {(Object.keys(LINK_METHODS) as LinkMethod[]).map((key) => {
                const option = LINK_METHODS[key]
                const id = `${noteId}-${key}`
                return (
                  <label
                    key={key}
                    htmlFor={id}
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm",
                      method === key && "border-primary bg-primary/5",
                    )}
                  >
                    <RadioGroupItem id={id} value={key} className="mt-0.5" />
                    <span className="flex flex-col gap-0.5">
                      <span className="font-medium">{option.label}</span>
                      <span className="leading-relaxed text-muted-foreground">{option.description}</span>
                    </span>
                  </label>
                )
              })}
            </RadioGroup>
            <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              {"Replying from the account's email address, or passing DKIM/DMARC, is not identity verification."}
            </p>
          </fieldset>

          <div className="flex flex-col gap-2">
            <label htmlFor={noteId} className="text-sm font-medium">
              Explanation
            </label>
            <Textarea
              id={noteId}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={LINK_NOTE_MAX}
              rows={3}
              placeholder="e.g. Called the customer on their registered mobile and confirmed their postcode."
              className="text-sm leading-relaxed"
            />
            <span className="text-xs text-muted-foreground">
              {noteValid
                ? `${LINK_NOTE_MAX - note.length} characters left`
                : noteLength < LINK_NOTE_MIN
                  ? `Describe the check you performed (at least ${LINK_NOTE_MIN} characters)`
                  : "Describe the check you performed in a sentence"}
            </span>
          </div>

          {error && (
            <p role="alert" className="text-sm leading-relaxed text-destructive">
              {error}
            </p>
          )}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}
              {expectedUserId ? "Change customer" : "Link customer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
