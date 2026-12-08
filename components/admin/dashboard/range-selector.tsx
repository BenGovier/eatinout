"use client"

import { useId, useState } from "react"
import { CalendarRange } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { addDays, daysBetweenInclusive, londonDateKey, MAX_CUSTOM_DAYS } from "@/lib/admin-insights/period"
import { formatRange } from "./format"

export type RangeSelection = { range: "7" | "30" | "90" } | { range: "custom"; from: string; to: string }

export function selectionToQuery(selection: RangeSelection) {
  const params = new URLSearchParams({ range: selection.range })
  if (selection.range === "custom") {
    params.set("from", selection.from)
    params.set("to", selection.to)
  }
  return params.toString()
}

function validateCustom(from: string, to: string, today: string): string | null {
  if (!from || !to) return "Choose a start and end date."
  if (from > to) return "The start date must be on or before the end date."
  if (to > today) return "The end date cannot be in the future."
  if (daysBetweenInclusive(from, to) > MAX_CUSTOM_DAYS) return `Choose ${MAX_CUSTOM_DAYS} days or fewer.`
  return null
}

export function RangeSelector({ value, onChange }: { value: RangeSelection; onChange: (next: RangeSelection) => void }) {
  const today = londonDateKey(new Date())
  const fieldId = useId()
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState(value.range === "custom" ? value.from : addDays(today, -29))
  const [to, setTo] = useState(value.range === "custom" ? value.to : today)
  const error = validateCustom(from, to, today)

  return (
    <div className="flex flex-wrap items-center gap-2">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={value.range === "custom" ? "" : value.range}
        onValueChange={(next) => {
          if (next === "7" || next === "30" || next === "90") onChange({ range: next })
        }}
        aria-label="Reporting period"
        className="gap-0 rounded-md bg-card"
      >
        {(["7", "30", "90"] as const).map((days) => (
          <ToggleGroupItem
            key={days}
            value={days}
            className="rounded-none px-3 first:rounded-l-md last:rounded-r-md data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
          >
            {days} days
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant={value.range === "custom" ? "default" : "outline"}
            size="sm"
            className={value.range === "custom" ? undefined : "bg-card"}
          >
            <CalendarRange aria-hidden className="size-4" />
            {value.range === "custom" ? formatRange(value.from, value.to) : "Custom"}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (error) return
              onChange({ range: "custom", from, to })
              setOpen(false)
            }}
          >
            <div className="flex flex-col gap-0.5">
              <p className="text-sm font-semibold text-foreground">Custom range</p>
              <p className="text-xs text-muted-foreground">Whole days in UK time, compared with the same number of days before.</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${fieldId}-from`} className="text-xs">From</Label>
                <Input id={`${fieldId}-from`} type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${fieldId}-to`} className="text-xs">To</Label>
                <Input id={`${fieldId}-to`} type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} />
              </div>
            </div>
            {error ? (
              <p className="text-xs text-admin-danger-foreground" role="status">
                {error}
              </p>
            ) : null}
            <Button type="submit" size="sm" disabled={Boolean(error)}>
              Apply range
            </Button>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  )
}
