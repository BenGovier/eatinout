"use client"

import { useState, type FormEvent } from "react"
import useSWR from "swr"
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { PageHeader } from "@/components/admin/patterns/page-header"
import type { DbDiagnostic } from "@/lib/national/automation/db-diagnostics"
import { DbDiagnosticDetails, readDiagnostic } from "@/components/admin/national/db-diagnostic-details"
import {
  LIMIT_BOUNDS,
  type AutomationSettings,
  type LimitKey,
  type SwitchKey,
  type UsageSummary,
} from "@/lib/national/automation/settings"

type SettingsResponse = {
  settings: AutomationSettings
  usage: UsageSummary & { month: string }
  environment: { kill_switch_enabled: boolean; firecrawl_configured: boolean; openai_configured: boolean; cron_configured: boolean }
}

class ApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly errors?: Record<string, string>,
    readonly diagnostic?: DbDiagnostic,
  ) {
    super(message)
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", cache: "no-store", ...init })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.success === false) {
    throw new ApiError(body.message ?? "Request failed", body.code, body.errors, readDiagnostic(body))
  }
  return body as T
}

const SWITCHES: Array<{ key: SwitchKey; title: string; description: string }> = [
  { key: "manual_scanning_enabled", title: "Manual scanning", description: "Allow administrators to start a scan of enabled sources." },
  { key: "scheduled_scanning_enabled", title: "Scheduled scanning", description: "Scan enabled sources automatically at their set frequency." },
  { key: "ai_extraction_enabled", title: "AI extraction", description: "Use OpenAI to turn scanned pages into offer candidates for review." },
  { key: "auto_publication_enabled", title: "Automatic publication", description: "Publish verified candidates without a further manual step. Requires lifecycle monitoring and scheduled scanning." },
  { key: "auto_expiry_enabled", title: "Lifecycle monitoring", description: "Check live automated offers daily. Pause them when they pass a known end date, when two complete checks in a row no longer find them, or when they cannot be verified for 72 hours. Failed scans never count as a withdrawal. Manual offers are never touched." },
  { key: "daily_summary_enabled", title: "Daily summary emails", description: "Email administrators a daily summary of scans, candidates and spend." },
]

const LIMITS: Array<{ key: LimitKey; title: string; unit: string; pounds?: boolean }> = [
  { key: "monthly_budget_pence", title: "Monthly API budget", unit: "£", pounds: true },
  { key: "daily_firecrawl_credit_limit", title: "Daily Firecrawl credits", unit: "credits" },
  { key: "monthly_firecrawl_credit_limit", title: "Monthly Firecrawl credits", unit: "credits" },
  { key: "max_sources_per_run", title: "Maximum sources per run", unit: "sources" },
  { key: "max_retries", title: "Maximum retries", unit: "retries" },
  { key: "max_input_tokens_per_extraction", title: "AI input tokens per extraction", unit: "tokens" },
  { key: "max_output_tokens_per_extraction", title: "AI output tokens per extraction", unit: "tokens" },
  { key: "monthly_ai_token_limit", title: "Monthly AI token limit", unit: "tokens" },
]

const pounds = (pence: number) => `£${(pence / 100).toFixed(2)}`
const count = (value: number) => value.toLocaleString("en-GB")

function SettingsEditor({ data, onSaved }: { data: SettingsResponse; onSaved: () => void }) {
  const [switches, setSwitches] = useState(() => Object.fromEntries(SWITCHES.map(({ key }) => [key, data.settings[key]])) as Record<SwitchKey, boolean>)
  const [limits, setLimits] = useState(
    () =>
      Object.fromEntries(
        LIMITS.map(({ key, pounds: isPounds }) => [key, isPounds ? String(data.settings[key] / 100) : String(data.settings[key])]),
      ) as Record<LimitKey, string>,
  )
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setErrors({})
    setMessage(null)
    const body: Record<string, unknown> = { ...switches, expected_version: data.settings.version }
    for (const { key, pounds: isPounds } of LIMITS) {
      const raw = Number(limits[key])
      body[key] = isPounds ? Math.round(raw * 100) : raw
    }
    try {
      const result = await request<{ unchanged?: boolean }>("/api/admin/national/automation/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      setMessage({ tone: "success", text: result.unchanged ? "No changes to save." : "Settings saved and audited." })
      onSaved()
    } catch (error) {
      if (error instanceof ApiError && error.errors) setErrors(error.errors)
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Failed to save settings" })
    } finally {
      setSaving(false)
    }
  }

  const { usage, environment } = data
  const budget = data.settings.monthly_budget_pence
  const usageRows = [
    { label: "API spend this month", estimated: pounds(usage.estimated.cost_pence), actual: pounds(usage.actual.cost_pence), limit: pounds(budget) },
    { label: "Firecrawl credits today", estimated: count(usage.estimated.firecrawl_credits_today), actual: count(usage.actual.firecrawl_credits_today), limit: count(data.settings.daily_firecrawl_credit_limit) },
    { label: "Firecrawl credits this month", estimated: count(usage.estimated.firecrawl_credits_month), actual: count(usage.actual.firecrawl_credits_month), limit: count(data.settings.monthly_firecrawl_credit_limit) },
    { label: "AI tokens this month", estimated: count(usage.estimated.ai_tokens_month), actual: count(usage.actual.ai_tokens_month), limit: count(data.settings.monthly_ai_token_limit) },
  ]

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Automation controls</CardTitle>
          <CardDescription>
            Each control is independent and off by default. Automatic publication only applies to offers found on verified
            sources, and offers added manually are never changed.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {SWITCHES.map(({ key, title, description }) => (
            <div key={key} className="flex items-start justify-between gap-6 py-4 first:pt-0 last:pb-0">
              <Label htmlFor={key} className="flex flex-col items-start gap-1 font-normal">
                <span className="font-medium text-foreground">{title}</span>
                <span className="text-pretty leading-relaxed text-muted-foreground">{description}</span>
              </Label>
              <Switch
                id={key}
                checked={switches[key]}
                onCheckedChange={(checked) => setSwitches((current) => ({ ...current, [key]: checked }))}
              />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Limits</CardTitle>
          <CardDescription>External API calls reserve budget against these limits before they run.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          {LIMITS.map(({ key, title, unit, pounds: isPounds }) => {
            const bounds = LIMIT_BOUNDS[key]
            return (
              <div key={key} className="flex flex-col gap-2">
                <Label htmlFor={key}>{title}</Label>
                <div className="flex items-center gap-2">
                  {isPounds ? <span className="text-sm text-muted-foreground">£</span> : null}
                  <Input
                    id={key}
                    type="number"
                    inputMode={isPounds ? "decimal" : "numeric"}
                    min={isPounds ? bounds.min / 100 : bounds.min}
                    max={isPounds ? bounds.max / 100 : bounds.max}
                    step={isPounds ? 0.01 : 1}
                    value={limits[key]}
                    onChange={(event) => setLimits((current) => ({ ...current, [key]: event.target.value }))}
                    aria-invalid={Boolean(errors[key])}
                    aria-describedby={`${key}-error`}
                    className="tabular-nums"
                  />
                  {isPounds ? null : <span className="whitespace-nowrap text-sm text-muted-foreground">{unit}</span>}
                </div>
                {errors[key] ? (
                  <p id={`${key}-error`} className="text-sm text-destructive">
                    {errors[key]}
                  </p>
                ) : null}
              </div>
            )
          })}
        </CardContent>
      </Card>

      <div className="flex flex-col-reverse items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        {message ? (
          <p role={message.tone === "error" ? "alert" : "status"} className={`flex items-center gap-2 text-sm ${message.tone === "error" ? "text-destructive" : "text-foreground"}`}>
            {message.tone === "error" ? <AlertCircle className="size-4" aria-hidden="true" /> : <CheckCircle2 className="size-4" aria-hidden="true" />}
            {message.text}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            {data.settings.updated_at ? `Last changed ${new Date(data.settings.updated_at).toLocaleString("en-GB")}` : "Default settings"}
          </p>
        )}
        <Button type="submit" disabled={saving}>
          {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
          Save settings
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Usage for {new Date(`${usage.month}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</CardTitle>
          <CardDescription>
            Estimated includes pending reservations. Actual is the cost recorded after each call completes.
            {usage.pending_reservations ? ` ${usage.pending_reservations} reservation(s) pending.` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th scope="col" className="py-2 pr-4 font-medium">Measure</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">Estimated</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">Actual</th>
                  <th scope="col" className="py-2 text-right font-medium">Limit</th>
                </tr>
              </thead>
              <tbody>
                {usageRows.map((row) => (
                  <tr key={row.label} className="border-b border-border last:border-0">
                    <th scope="row" className="py-2 pr-4 text-left font-normal text-foreground">{row.label}</th>
                    <td className="py-2 pr-4 text-right tabular-nums">{row.estimated}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{row.actual}</td>
                    <td className="py-2 text-right tabular-nums text-muted-foreground">{row.limit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Environment</CardTitle>
          <CardDescription>Needed for later phases. None of these are required now.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Badge variant={environment.kill_switch_enabled ? "default" : "outline"}>
            NATIONAL_AUTOMATION_ENABLED {environment.kill_switch_enabled ? "on" : "off"}
          </Badge>
          <Badge variant="outline">FIRECRAWL_API_KEY {environment.firecrawl_configured ? "set" : "not set"}</Badge>
          <Badge variant="outline">OPENAI_API_KEY {environment.openai_configured ? "set" : "not set"}</Badge>
          <Badge variant="outline">CRON_SECRET {environment.cron_configured ? "set" : "not set"}</Badge>
        </CardContent>
      </Card>
    </form>
  )
}

export function AutomationSettingsForm() {
  const { data, error, isLoading, mutate } = useSWR<SettingsResponse>("/api/admin/national/automation/settings", (url: string) =>
    request<SettingsResponse>(url),
  )
  const apiError = error as ApiError | undefined

  return (
    <div className="flex flex-col">
      <PageHeader title="Automation Settings" description="Controls and spending limits for automated national offer discovery." />
      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Loading settings
        </div>
      ) : apiError ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 p-10 text-center">
            <AlertCircle className="size-5 text-destructive" aria-hidden="true" />
            <p className="font-medium text-foreground">
              {apiError.code === "missing_table" ? "Automation not installed" : "Could not load settings"}
            </p>
            <p className="max-w-md text-pretty text-sm leading-relaxed text-muted-foreground">{apiError.message}</p>
            <div className="w-full max-w-md text-left">
              <DbDiagnosticDetails diagnostic={apiError.diagnostic} />
            </div>
          </CardContent>
        </Card>
      ) : data ? (
        <SettingsEditor key={data.settings.version} data={data} onSaved={() => mutate()} />
      ) : null}
    </div>
  )
}
