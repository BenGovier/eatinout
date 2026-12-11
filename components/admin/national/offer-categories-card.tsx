"use client"

import { useEffect, useState } from "react"
import useSWR from "swr"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { CategoryPicker } from "@/components/admin/national/category-picker"
import type { OfferClassification } from "@/lib/national/classification/handlers"

type Response = { success: boolean; classification?: OfferClassification; message?: string }

async function call(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, { credentials: "include", cache: "no-store", ...init })
  const body = (await res.json().catch(() => ({}))) as Response
  if (!res.ok || !body.success) throw new Error(body.message || "Categories are unavailable")
  return body
}

const STATUS_TEXT: Record<OfferClassification["status"], string> = {
  pending: "Waiting for automatic categorisation.",
  classified: "Categorised automatically by AI.",
  needs_attention: "Automatic categorisation failed. Choose categories below.",
  admin: "Set by an admin. AI will not change these categories.",
  unqueued: "Not categorised yet.",
}

export function OfferCategoriesCard({ brandId, offerId }: { brandId: string; offerId: string }) {
  const url = `/api/admin/national/brands/${encodeURIComponent(brandId)}/offers/${encodeURIComponent(offerId)}/classification`
  const { data, error, isLoading, mutate } = useSWR(url, (key: string) => call(key).then((r) => r.classification ?? null))
  const [tagIds, setTagIds] = useState<string[]>([])
  const [busy, setBusy] = useState<"save" | "ai" | null>(null)
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null)

  useEffect(() => {
    if (data) setTagIds(data.tagIds)
  }, [data])

  async function save(mode: "admin" | "ai") {
    setBusy(mode === "admin" ? "save" : "ai")
    setMessage(null)
    try {
      const body = await call(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "admin" ? { mode, tag_ids: tagIds } : { mode }),
      })
      await mutate(body.classification ?? null, { revalidate: false })
      setMessage({ tone: "ok", text: body.message ?? "Saved." })
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "Failed to save categories" })
    } finally {
      setBusy(null)
    }
  }

  const dirty = data ? [...tagIds].sort().join() !== [...data.tagIds].sort().join() : false

  return (
    <Card className="shadow-md">
      <CardHeader>
        <CardTitle className="text-red-700">Categories</CardTitle>
        <CardDescription>
          Used for search and filters. Categories never change the offer&apos;s price, dates or terms.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Loading categories
          </p>
        ) : error || !data ? (
          <p className="text-sm text-muted-foreground">{error instanceof Error ? error.message : "Categories are unavailable"}</p>
        ) : (
          <>
            <p className="text-sm text-foreground">{STATUS_TEXT[data.status]}</p>
            <CategoryPicker value={tagIds} onChange={setTagIds} disabled={busy !== null} />
            {message ? (
              <p role="status" className={message.tone === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
                {message.text}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => save("admin")} disabled={busy !== null || (!dirty && data.status === "admin")}>
                {busy === "save" ? <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" /> : null}
                Save categories
              </Button>
              {data.adminLocked ? (
                <Button type="button" variant="outline" onClick={() => save("ai")} disabled={busy !== null}>
                  {busy === "ai" ? <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" /> : null}
                  Let AI categorise
                </Button>
              ) : null}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
