"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import useSWR from "swr"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type InviteInfo = { success: boolean; message: string; email?: string; roleName?: string; hasAccount?: boolean; needsPassword?: boolean }

const fetchInvite = async (url: string): Promise<InviteInfo> => {
  const res = await fetch(url, { cache: "no-store" })
  return res.json().catch(() => ({ success: false, message: "We couldn't load this invitation." }))
}

export function AcceptInviteForm({ token }: { token: string }) {
  const { data, isLoading } = useSWR(
    token ? `/api/auth/staff/accept-invite?token=${encodeURIComponent(token)}` : null,
    fetchInvite,
    { revalidateOnFocus: false },
  )
  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [error, setError] = useState("")
  const [done, setDone] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  if (!token) return <Message title="Invitation link missing" body="Open the link from your invitation email." />
  if (isLoading || !data) return <p className="text-sm text-muted-foreground">Checking your invitation...</p>
  if (!data.success) return <Message title="Invitation unavailable" body={data.message} />
  if (done) {
    return (
      <div className="flex flex-col gap-4">
        <Message title="You're all set" body="Your staff access is ready. Sign in with your email and password, then enter the code we email you." />
        <Button asChild className="h-12 rounded-xl">
          <Link href="/sign-in">Go to sign in</Link>
        </Button>
      </div>
    )
  }

  const hasAccount = Boolean(data.hasAccount)
  const confirmExisting = hasAccount && !data.needsPassword

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError("")
    if (!confirmExisting && password !== confirm) {
      setError("Passwords don't match")
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch("/api/auth/staff/accept-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password, firstName, lastName }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(body.message || "We couldn't accept this invitation.")
        return
      }
      setDone(true)
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground text-balance">Join the EatinOut team</h1>
        <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
          You&apos;ve been invited as <span className="font-semibold text-foreground">{data.roleName}</span> using{" "}
          <span className="font-semibold text-foreground">{data.email}</span>.
          {confirmExisting
            ? " Confirm your existing password to accept."
            : hasAccount
              ? " Create a password for your existing account to accept."
              : " Set up your account to accept."}
        </p>
      </div>

      {!hasAccount && (
        <div className="flex gap-3">
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="first-name">First name</Label>
            <Input id="first-name" required maxLength={60} autoComplete="given-name" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
          </div>
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="last-name">Last name</Label>
            <Input id="last-name" required maxLength={60} autoComplete="family-name" value={lastName} onChange={(e) => setLastName(e.target.value)} />
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <Label htmlFor="invite-password">{confirmExisting ? "Your password" : "Create a password"}</Label>
        <Input
          id="invite-password"
          type="password"
          required
          minLength={confirmExisting ? 1 : 10}
          autoComplete={confirmExisting ? "current-password" : "new-password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {!confirmExisting && <p className="text-xs text-muted-foreground">At least 10 characters.</p>}
      </div>

      {!confirmExisting && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="invite-confirm">Confirm password</Label>
          <Input id="invite-confirm" type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-primary">
          {error}
        </p>
      )}

      <Button type="submit" disabled={submitting} className="h-12 rounded-xl">
        {submitting ? "Accepting..." : "Accept invitation"}
      </Button>
    </form>
  )
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-xl font-bold text-foreground">{title}</h1>
      <p className="text-sm leading-relaxed text-muted-foreground">{body}</p>
    </div>
  )
}
