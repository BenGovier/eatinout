"use client"

import Link from "next/link"
import useSWR from "swr"
import { CheckCircle2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ItemRow } from "@/components/admin/national/review-dashboard"
import type { ReviewDashboard } from "@/lib/national/merchant-management"

type Response = ReviewDashboard & { success: boolean; message?: string }

async function fetcher(url: string): Promise<Response> {
  const res = await fetch(url, { credentials: "include", cache: "no-store" })
  const body = (await res.json().catch(() => ({}))) as Response
  if (!res.ok || !body.success) throw new Error(body.message || "Failed to load this merchant's open items")
  return body
}

/** The merchant's slice of the central review dashboard, with the same one-click actions. */
export function MerchantWorkCard({ brandId }: { brandId: string }) {
  const { data, error, isLoading, mutate } = useSWR("/api/admin/national/review", fetcher, { revalidateOnFocus: true })
  const items = data?.items.filter((item) => item.brandId === brandId) ?? []
  const pending = data?.merchants.find((merchant) => merchant.id === brandId)?.pendingApprovals ?? 0

  return (
    <Card className="shadow-md">
      <CardHeader>
        <CardTitle>Needs attention</CardTitle>
        <CardDescription>Deadlines, renewal checks, scan failures and setup steps for this merchant.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 p-0 pb-4">
        {isLoading ? (
          <p className="flex items-center gap-2 px-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Loading…
          </p>
        ) : error ? (
          <p role="alert" className="px-6 text-sm text-destructive">
            {error instanceof Error ? error.message : "Couldn't load open items"}
          </p>
        ) : items.length === 0 ? (
          <p className="flex items-center gap-2 px-6 text-sm text-muted-foreground">
            <CheckCircle2 className="size-4 text-green-700" aria-hidden="true" />
            Nothing needs attention.
          </p>
        ) : (
          <ul className="flex flex-col border-y border-border">
            {items.map((item) => (
              <ItemRow key={item.key} item={item} onDone={() => mutate()} />
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2 px-6">
          {pending > 0 ? (
            <Button size="sm" asChild>
              <Link href="/admin/national/approvals">
                {pending} pending {pending === 1 ? "approval" : "approvals"}
              </Link>
            </Button>
          ) : null}
          <Button size="sm" variant="outline" asChild>
            <Link href="/admin/national/review">All merchants</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
