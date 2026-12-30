"use client"

import { useEffect, useRef, useState } from "react"
import { Check, Copy } from "lucide-react"
import { DISH25_CODE } from "@/components/dish25/campaign"

type Status = "idle" | "copied" | "failed"

function legacyCopy(text: string) {
  const field = document.createElement("textarea")
  field.value = text
  field.setAttribute("readonly", "")
  field.style.position = "fixed"
  field.style.opacity = "0"
  document.body.appendChild(field)
  field.select()
  const ok = document.execCommand("copy")
  document.body.removeChild(field)
  return ok
}

export function CopyCode({ variant, location }: { variant: "inline" | "panel"; location: string }) {
  const [status, setStatus] = useState<Status>("idle")
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  async function copy() {
    let ok = false
    try {
      await navigator.clipboard.writeText(DISH25_CODE)
      ok = true
    } catch {
      try {
        ok = legacyCopy(DISH25_CODE)
      } catch {
        ok = false
      }
    }
    setStatus(ok ? "copied" : "failed")
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setStatus("idle"), 3000)
  }

  const announcement =
    status === "copied"
      ? `Code ${DISH25_CODE} copied`
      : status === "failed"
        ? `Could not copy. Your code is ${DISH25_CODE}`
        : ""
  const Icon = status === "copied" ? Check : Copy

  if (variant === "panel") {
    return (
      <div className="d25-code-panel">
        <span className="d25-code-panel-code">{DISH25_CODE}</span>
        <button
          type="button"
          className="d25-code-panel-btn"
          onClick={copy}
          data-home-event="dish25_code_copy"
          data-home-location={location}
        >
          {status === "copied" ? "Copied" : "Copy code"}
          <Icon className="h-4 w-4" aria-hidden="true" />
        </button>
        <span role="status" className="sr-only">
          {announcement}
        </span>
      </div>
    )
  }

  return (
    <p className="d25-code-line">
      <span>Use code</span>
      <button
        type="button"
        className="d25-code-chip"
        onClick={copy}
        aria-label={`Copy code ${DISH25_CODE}`}
        data-home-event="dish25_code_copy"
        data-home-location={location}
      >
        <strong>{DISH25_CODE}</strong>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </button>
      <span>{status === "copied" ? "copied" : "at checkout"}</span>
      <span role="status" className="sr-only">
        {announcement}
      </span>
    </p>
  )
}
