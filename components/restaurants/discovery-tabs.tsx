"use client"

import { useRef, type KeyboardEvent } from "react"
import { Lock, Tag } from "lucide-react"

export type DiscoveryTab = "chains" | "independent"

export const DISCOVERY_TABS: { id: DiscoveryTab; label: string; note: string; icon: typeof Tag }[] = [
  { id: "chains", label: "Big chain offers", note: "Free", icon: Tag },
  { id: "independent", label: "Independent offers", note: "Members", icon: Lock },
]

export function discoveryTabId(tab: DiscoveryTab) {
  return `discovery-tab-${tab}`
}

export function discoveryPanelId(tab: DiscoveryTab) {
  return `discovery-panel-${tab}`
}

export function DiscoveryTabs({ active, onChange }: { active: DiscoveryTab; onChange: (tab: DiscoveryTab) => void }) {
  const refs = useRef<Record<DiscoveryTab, HTMLButtonElement | null>>({ chains: null, independent: null })

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return
    event.preventDefault()
    const index = DISCOVERY_TABS.findIndex((tab) => tab.id === active)
    const last = DISCOVERY_TABS.length - 1
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? last : event.key === "ArrowRight" ? (index + 1) % (last + 1) : (index - 1 + last + 1) % (last + 1)
    const tab = DISCOVERY_TABS[next].id
    onChange(tab)
    refs.current[tab]?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label="Offer type"
      onKeyDown={onKeyDown}
      className="grid grid-cols-2 gap-1 rounded-2xl border border-gray-200 bg-white p-1 shadow-sm"
    >
      {DISCOVERY_TABS.map(({ id, label, note, icon: Icon }) => {
        const selected = id === active
        return (
          <button
            key={id}
            ref={(el) => {
              refs.current[id] = el
            }}
            type="button"
            role="tab"
            id={discoveryTabId(id)}
            aria-selected={selected}
            aria-controls={discoveryPanelId(id)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(id)}
            className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC3545] focus-visible:ring-offset-1 ${
              selected ? "bg-[#DC3545] text-white shadow-sm" : "text-gray-800 hover:bg-[#DC3545]/5"
            }`}
          >
            <span className="text-pretty text-sm font-extrabold leading-tight sm:text-base">{label}</span>
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide ${
                selected ? "text-white/85" : "text-gray-500"
              }`}
            >
              <Icon className="h-3 w-3" aria-hidden="true" />
              {note}
            </span>
          </button>
        )
      })}
    </div>
  )
}
