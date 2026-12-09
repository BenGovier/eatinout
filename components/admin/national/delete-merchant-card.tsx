"use client"

import { useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import useSWR from "swr"
import { AlertCircle, Loader2, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type Blockers = { claims: number; events: number; publishedOffers: number }
type CheckResponse = { success: boolean; blockers?: Blockers; canDelete?: boolean; code?: string; message?: string }

async function fetchCheck(url: string): Promise<CheckResponse> {
  const res = await fetch(url, { credentials: "include", cache: "no-store" })
  return ((await res.json().catch(() => ({}))) as CheckResponse) ?? { success: false }
}

function describeBlockers(b: Blockers) {
  const parts: string[] = []
  if (b.publishedOffers > 0) parts.push(`${b.publishedOffers} offer${b.publishedOffers === 1 ? " has" : "s have"} been published`)
  if (b.claims > 0) parts.push(`${b.claims} claim${b.claims === 1 ? "" : "s"}`)
  if (b.events > 0) parts.push(`${b.events} tracking event${b.events === 1 ? "" : "s"}`)
  return parts.join(", ")
}

/** Deletes merchants that were never used. Anything with history must be archived instead, so reporting stays intact. */
export function DeleteMerchantCard({ brandId, brandName }: { brandId: string; brandName: string }) {
  const router = useRouter()
  const { data, isLoading, mutate } = useSWR(`/api/admin/national/brands/${brandId}/deletion`, fetchCheck)
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      const res = await fetch(`/api/admin/national/brands/${brandId}/deletion`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm_name: typed }),
      })
      const body = (await res.json().catch(() => ({}))) as CheckResponse
      if (!res.ok || !body.success) {
        setError(body.message || "Failed to delete the merchant")
        if (body.code === "has_history") mutate()
        return
      }
      router.push("/admin/national/brands")
    } catch {
      setError("Failed to delete the merchant")
    } finally {
      setBusy(false)
    }
  }

  const notInstalled = data?.code === "not_installed"
  const blockers = data?.blockers
  const deletable = Boolean(data?.success && data.canDelete)

  return (
    <Card className="shadow-md">
      <CardHeader>
        <CardTitle className="text-red-700">Delete merchant</CardTitle>
        <CardDescription>Only for merchants added by mistake. Merchants with any history are archived instead.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Checking
          </p>
        ) : notInstalled ? (
          <p className="text-sm text-muted-foreground">Available once the merchant management update is installed.</p>
        ) : !data?.success ? (
          <p className="text-sm text-destructive">{data?.message || "Could not check whether this merchant can be deleted."}</p>
        ) : deletable ? (
          <p className="text-sm text-muted-foreground">
            Nothing has been published or claimed. Deleting also removes its sources, drafts and scan history.
          </p>
        ) : blockers ? (
          <p className="text-sm text-muted-foreground">
            Cannot be deleted: {describeBlockers(blockers)}. Archive it with the status controls above to retire it while keeping its history.
          </p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="self-start border-red-200 text-red-700 hover:bg-red-50"
          disabled={!deletable}
          onClick={() => {
            setTyped("")
            setError("")
            setOpen(true)
          }}
        >
          <Trash2 className="size-4" aria-hidden="true" />
          Delete merchant
        </Button>
      </CardContent>

      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent>
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Delete {brandName}?</DialogTitle>
              <DialogDescription>This cannot be undone. Type the merchant name to confirm.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <Label htmlFor="confirm-merchant-name">Merchant name</Label>
              <Input
                id="confirm-merchant-name"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                placeholder={brandName}
              />
            </div>
            {error ? (
              <p role="alert" className="flex gap-2 text-sm text-destructive">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" className="bg-red-600 text-white hover:bg-red-700" disabled={busy || typed.trim() !== brandName.trim()}>
                {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                Delete permanently
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
