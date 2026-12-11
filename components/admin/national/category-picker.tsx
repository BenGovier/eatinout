"use client"

import useSWR from "swr"
import { Check, Loader2 } from "lucide-react"
import type { TaxonomyTag } from "@/lib/national/classification/handlers"
import { TAXONOMY_GROUPS, type TaxonomyGroup } from "@/lib/national/classification/taxonomy"

const GROUP_LABEL: Record<TaxonomyGroup, string> = {
  food: "Food type",
  deal: "Saving type",
  occasion: "Dining occasion",
  price: "Price",
}

type TaxonomyResponse = { success: boolean; tags?: TaxonomyTag[]; message?: string }

async function fetchTaxonomy(url: string): Promise<TaxonomyTag[]> {
  const res = await fetch(url, { credentials: "include", cache: "no-store" })
  const body = (await res.json().catch(() => ({}))) as TaxonomyResponse
  if (!res.ok || !body.success || !body.tags) throw new Error(body.message || "Categories are unavailable")
  return body.tags
}

export function useTaxonomy() {
  return useSWR("/api/admin/national/classification/taxonomy", fetchTaxonomy, { revalidateOnFocus: false })
}

export function CategoryPicker({
  value,
  onChange,
  disabled,
}: {
  value: string[]
  onChange: (next: string[]) => void
  disabled?: boolean
}) {
  const { data: tags, error, isLoading } = useTaxonomy()
  const selected = new Set(value)

  if (isLoading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        Loading categories
      </p>
    )
  }
  if (error || !tags) {
    return <p className="text-sm text-muted-foreground">{error instanceof Error ? error.message : "Categories are unavailable"}</p>
  }

  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange([...next])
  }

  return (
    <div className="flex flex-col gap-4">
      {TAXONOMY_GROUPS.map((group) => {
        const groupTags = tags.filter((tag) => tag.group === group)
        if (groupTags.length === 0) return null
        return (
          <fieldset key={group} className="flex flex-col gap-2">
            <legend className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{GROUP_LABEL[group]}</legend>
            <div className="flex flex-wrap gap-2">
              {groupTags.map((tag) => {
                const on = selected.has(tag.id)
                return (
                  <button
                    key={tag.id}
                    type="button"
                    aria-pressed={on}
                    disabled={disabled}
                    onClick={() => toggle(tag.id)}
                    className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
                      on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:bg-muted"
                    }`}
                  >
                    {on ? <Check className="size-3.5" aria-hidden="true" /> : null}
                    {tag.name}
                  </button>
                )
              })}
            </div>
          </fieldset>
        )
      })}
    </div>
  )
}
