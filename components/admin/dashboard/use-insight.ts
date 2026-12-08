"use client"

import useSWR from "swr"
import type { InsightResponse, InsightSection } from "@/lib/admin-insights/types"

export class InsightFetchError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = "InsightFetchError"
  }
}

async function fetchInsight<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store" })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body?.success) {
    throw new InsightFetchError(response.status, body?.message ?? "This section is temporarily unavailable")
  }
  return body as T
}

/** One request per dashboard section; no polling or focus revalidation. */
export function useInsight<S extends InsightSection>(section: S, query: string) {
  return useSWR<InsightResponse<S>, InsightFetchError>(
    `/api/admin/insights/${section}${query ? `?${query}` : ""}`,
    fetchInsight,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      refreshInterval: 0,
      shouldRetryOnError: false,
      keepPreviousData: true,
    },
  )
}

export type InsightState<S extends InsightSection> = ReturnType<typeof useInsight<S>>
