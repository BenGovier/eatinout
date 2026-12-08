"use client"

import { useState } from "react"
import { Check, Loader2, Minus, RefreshCw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { describeAutomationReason } from "@/lib/national/automation/automation-reasons"

type Mode = "pending" | "rejected"

type ReprocessResponse = {
  success: boolean
  result?: string
  message?: string
  outstanding?: string[]
  steps?: {
    source_fetched: boolean
    fresh_extraction: boolean
    candidate_updated: boolean
    revalidated: boolean
    new_candidates: number
  }
}

const COPY: Record<Mode, { button: string; title: string; description: string }> = {
  pending: {
    button: "Reprocess",
    title: "Reprocess this candidate",
    description:
      "Reads the restaurant page again, extracts the offer with the current engine and re-runs every check. The candidate is updated in place. Nothing is published, and it uses one page read and one extraction from your monthly allowance.",
  },
  rejected: {
    button: "Restore and reprocess",
    title: "Restore and reprocess this candidate",
    description:
      "Reads the restaurant page again and extracts the offer with the current engine. If the page now shows a different version, it becomes a new pending candidate; the original rejection stays in history. Nothing is published, and it uses one page read and one extraction from your monthly allowance.",
  },
}

function Step({ done, label }: { done: boolean | null; label: string }) {
  const Icon = done === null ? Minus : done ? Check : X
  return (
    <li className="flex items-center gap-2 text-sm leading-relaxed">
      <Icon className={done ? "size-4 text-foreground" : "size-4 text-muted-foreground"} aria-hidden="true" />
      <span className={done ? "text-foreground" : "text-muted-foreground"}>{label}</span>
      <span className="sr-only">{done === null ? "not applicable" : done ? "done" : "not done"}</span>
    </li>
  )
}

export function ReprocessAction({ candidateId, mode, onFinished }: { candidateId: string; mode: Mode; onFinished: () => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [response, setResponse] = useState<ReprocessResponse | null>(null)
  const copy = COPY[mode]

  async function run() {
    setBusy(true)
    setResponse(null)
    try {
      const res = await fetch(`/api/admin/national/automation/candidates/${candidateId}/reprocess`, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      })
      const body = (await res.json().catch(() => ({}))) as ReprocessResponse
      setResponse({ ...body, success: res.ok && body.success !== false, message: body.message ?? "Reprocessing failed" })
    } catch {
      setResponse({ success: false, message: "Could not reach the server. Nothing was changed" })
    } finally {
      setBusy(false)
    }
  }

  function close(next: boolean) {
    if (busy) return
    setOpen(next)
    if (!next) {
      if (response?.steps?.candidate_updated || response?.steps?.revalidated) onFinished()
      setResponse(null)
    }
  }

  const steps = response?.steps
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <RefreshCw className="size-4" aria-hidden="true" />
        {copy.button}
      </Button>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription className="text-pretty leading-relaxed">{copy.description}</DialogDescription>
          </DialogHeader>

          {busy ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              Reading the page and extracting. This can take up to a minute
            </p>
          ) : response ? (
            <div className="flex flex-col gap-3" role={response.success ? "status" : "alert"}>
              <p className={response.success ? "text-sm leading-relaxed text-foreground" : "text-sm leading-relaxed text-destructive"}>
                {response.message}
              </p>
              {steps ? (
                <ul className="flex flex-col gap-1" aria-label="What happened">
                  <Step done={steps.source_fetched} label="Restaurant page read" />
                  <Step done={steps.fresh_extraction} label="Fresh extraction completed" />
                  <Step done={steps.candidate_updated} label={mode === "pending" ? "Candidate updated with new data" : "New pending candidate created"} />
                  <Step done={steps.revalidated} label="Checks run again" />
                  {steps.new_candidates > 0 ? (
                    <Step done label={`${steps.new_candidates} other offer${steps.new_candidates === 1 ? "" : "s"} on the page sent to the queue`} />
                  ) : null}
                </ul>
              ) : null}
              {response.outstanding && response.outstanding.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-medium text-foreground">Still needed before publication</p>
                  <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-muted-foreground">
                    {response.outstanding.map((code) => (
                      <li key={code}>{describeAutomationReason(code)}</li>
                    ))}
                  </ul>
                </div>
              ) : response.success && steps?.revalidated ? (
                <p className="text-sm leading-relaxed text-muted-foreground">All checks pass. Review it in the queue to approve.</p>
              ) : null}
            </div>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => close(false)} disabled={busy}>
              {response ? "Close" : "Cancel"}
            </Button>
            {response ? null : (
              <Button onClick={run} disabled={busy}>
                {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                {copy.button}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
