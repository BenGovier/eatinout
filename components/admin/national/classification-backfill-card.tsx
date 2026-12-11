"use client"

import { useState } from "react"
import useSWR from "swr"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

type Counts = { pending: number; classified: number; needs_attention: number; admin: number; unqueued: number }
type Response = { success: boolean; counts?: Counts; message?: string }

const URL = "/api/admin/national/classification"

async function call(init?: RequestInit): Promise<Response> {
  const res = await fetch(URL, { credentials: "include", cache: "no-store", ...init })
  const body = (await res.json().catch(() => ({}))) as Response
  if (!res.ok || !body.success) throw new Error(body.message || "Classification status is unavailable")
  return body
}

const ROWS: { key: keyof Counts; label: string }[] = [
  { key: "classified", label: "Categorised by AI" },
  { key: "admin", label: "Set by an admin" },
  { key: "pending", label: "Waiting" },
  { key: "needs_attention", label: "Needs attention" },
  { key: "unqueued", label: "Not categorised yet" },
]

export function ClassificationBackfillCard() {
  const { data, error, isLoading, mutate } = useSWR(URL, () => call().then((r) => r.counts ?? null))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null)

  async function run() {
    setBusy(true)
    setMessage(null)
    try {
      const body = await call({ method: "POST" })
      await mutate(body.counts ?? null, { revalidate: false })
      setMessage({ tone: "ok", text: body.message ?? "Classification started." })
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "Failed to start classification" })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="shadow-md">
      <CardHeader>
        <CardTitle className="text-red-700">Offer categories</CardTitle>
        <CardDescription className="text-pretty leading-relaxed">
          Categorise existing offers from their stored details. Websites are not rescanned, and AI spend counts toward the monthly
          automation budget.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Loading status
          </p>
        ) : error || !data ? (
          <p className="text-sm text-muted-foreground">{error instanceof Error ? error.message : "Classification status is unavailable"}</p>
        ) : (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {ROWS.map((row) => (
              <div key={row.key} className="flex flex-col gap-1 rounded-md border border-border p-3">
                <dt className="text-xs text-muted-foreground">{row.label}</dt>
                <dd className="text-lg font-semibold tabular-nums text-foreground">{data[row.key]}</dd>
              </div>
            ))}
          </dl>
        )}
        {message ? (
          <p role="status" className={message.tone === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
            {message.text}
          </p>
        ) : null}
        <div>
          <Button type="button" onClick={run} disabled={busy || Boolean(error)}>
            {busy ? <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" /> : null}
            {busy ? "Categorising…" : "Categorise existing offers"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
