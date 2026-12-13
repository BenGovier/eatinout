"use client"

import { useEffect, useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

type LoginData = Record<string, unknown>

export function StaffCodeStep({
  maskedEmail,
  onVerified,
  onCancel,
}: {
  maskedEmail: string
  onVerified: (data: LoginData) => void
  onCancel: () => void
}) {
  const [code, setCode] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [cooldown, setCooldown] = useState(60)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  async function verify(event: FormEvent) {
    event.preventDefault()
    setSubmitting(true)
    setError("")
    setNotice("")
    try {
      const res = await fetch("/api/auth/staff/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.message || "That code didn't work")
        if (data.code === "expired" || data.code === "no_challenge" || data.code === "locked") setCode("")
        return
      }
      onVerified(data)
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setSubmitting(false)
    }
  }

  async function resend() {
    setError("")
    setNotice("")
    try {
      const res = await fetch("/api/auth/staff/resend-code", { method: "POST" })
      const data = await res.json().catch(() => ({}))
      if (typeof data.cooldownSeconds === "number") setCooldown(data.cooldownSeconds)
      if (!res.ok) {
        setError(data.message || "We couldn't send a new code")
        return
      }
      setCode("")
      setNotice("We've sent a new code.")
    } catch {
      setError("Network error. Please try again.")
    }
  }

  return (
    <form onSubmit={verify} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-bold text-foreground">Check your email</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          We sent a 6-digit code to {maskedEmail}. It expires in 10 minutes.
        </p>
      </div>
      <label htmlFor="staff-code" className="sr-only">
        Sign-in code
      </label>
      <Input
        id="staff-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        autoFocus
        value={code}
        onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
        placeholder="123456"
        className="h-12 w-full rounded-xl border border-[#ecdfcb] bg-[#faf7f1] text-center font-mono text-xl tracking-[0.5em]"
      />
      {error && (
        <p role="alert" className="text-sm text-primary">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm font-medium text-foreground">
          {notice}
        </p>
      )}
      <Button
        type="submit"
        disabled={submitting || code.length !== 6}
        className="h-14 w-full rounded-xl bg-[#1a1a1a] text-lg font-semibold text-white hover:bg-[#1a1a1a]/90"
      >
        {submitting ? "Verifying..." : "Verify and sign in"}
      </Button>
      <div className="flex items-center justify-between text-sm">
        <button type="button" onClick={onCancel} className="font-medium text-muted-foreground hover:underline">
          Use a different account
        </button>
        <button
          type="button"
          onClick={() => void resend()}
          disabled={cooldown > 0}
          className="font-medium text-primary hover:underline disabled:text-muted-foreground disabled:no-underline"
        >
          {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
        </button>
      </div>
    </form>
  )
}
