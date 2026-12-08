export const SETTINGS_ID = "00000000-0000-0000-0000-000000000001"

export const SWITCH_KEYS = [
  "manual_scanning_enabled",
  "scheduled_scanning_enabled",
  "ai_extraction_enabled",
  "auto_publication_enabled",
  "auto_expiry_enabled",
  "daily_summary_enabled",
] as const
export type SwitchKey = (typeof SWITCH_KEYS)[number]

/** Bounds mirror the database check constraints. */
export const LIMIT_BOUNDS = {
  monthly_budget_pence: { min: 0, max: 100000 },
  daily_firecrawl_credit_limit: { min: 0, max: 100000 },
  monthly_firecrawl_credit_limit: { min: 0, max: 1000000 },
  max_sources_per_run: { min: 1, max: 100 },
  max_retries: { min: 0, max: 5 },
  max_input_tokens_per_extraction: { min: 500, max: 200000 },
  max_output_tokens_per_extraction: { min: 100, max: 32000 },
  monthly_ai_token_limit: { min: 0, max: 100000000 },
} as const
export type LimitKey = keyof typeof LIMIT_BOUNDS
export const LIMIT_KEYS = Object.keys(LIMIT_BOUNDS) as LimitKey[]

export type AutomationSettings = Record<SwitchKey, boolean> &
  Record<LimitKey, number> & { version: number; updated_by: string | null; updated_at: string | null }

export const DEFAULT_SETTINGS: AutomationSettings = {
  manual_scanning_enabled: false,
  scheduled_scanning_enabled: false,
  ai_extraction_enabled: false,
  auto_publication_enabled: false,
  auto_expiry_enabled: false,
  daily_summary_enabled: false,
  monthly_budget_pence: 5000,
  daily_firecrawl_credit_limit: 150,
  monthly_firecrawl_credit_limit: 4500,
  max_sources_per_run: 10,
  max_retries: 2,
  max_input_tokens_per_extraction: 12000,
  max_output_tokens_per_extraction: 1500,
  monthly_ai_token_limit: 2000000,
  version: 1,
  updated_by: null,
  updated_at: null,
}

export const SETTINGS_COLUMNS = [...SWITCH_KEYS, ...LIMIT_KEYS, "version", "updated_by", "updated_at"].join(", ")

export type SettingsValues = Record<SwitchKey, boolean> & Record<LimitKey, number>

export type SettingsValidation =
  | { ok: true; values: SettingsValues; expectedVersion: number }
  | { ok: false; errors: Record<string, string> }

/** Requires every editable field, rejects unknown fields, and checks types and bounds. */
export function validateSettingsUpdate(body: unknown): SettingsValidation {
  const errors: Record<string, string> = {}
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, errors: { form: "Invalid request" } }
  const input = body as Record<string, unknown>
  const allowed = new Set<string>([...SWITCH_KEYS, ...LIMIT_KEYS, "expected_version"])
  for (const key of Object.keys(input)) if (!allowed.has(key)) errors[key] = "Unknown setting"

  const expectedVersion = input.expected_version
  if (!Number.isInteger(expectedVersion) || (expectedVersion as number) < 1) {
    errors.expected_version = "expected_version is required"
  }

  const values = {} as SettingsValues
  for (const key of SWITCH_KEYS) {
    if (typeof input[key] !== "boolean") errors[key] = "Must be on or off"
    else values[key] = input[key] as boolean
  }
  for (const key of LIMIT_KEYS) {
    const value = input[key]
    const { min, max } = LIMIT_BOUNDS[key]
    if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
      errors[key] = `Must be a whole number between ${min.toLocaleString("en-GB")} and ${max.toLocaleString("en-GB")}`
    } else values[key] = value as number
  }
  if (
    !errors.daily_firecrawl_credit_limit &&
    !errors.monthly_firecrawl_credit_limit &&
    values.daily_firecrawl_credit_limit > values.monthly_firecrawl_credit_limit
  ) {
    errors.daily_firecrawl_credit_limit = "Daily credits cannot exceed monthly credits"
  }

  // Offers without dates are only safe to publish automatically while scheduled lifecycle monitoring can pause
  // them. Mirrors national_automation_settings_lifecycle_publication_check.
  if (
    values.auto_publication_enabled === true &&
    (values.auto_expiry_enabled === false || values.scheduled_scanning_enabled === false)
  ) {
    errors.auto_publication_enabled = "Turn on lifecycle monitoring and scheduled scanning before automatic publication"
  }

  if (Object.keys(errors).length) return { ok: false, errors }
  return { ok: true, values, expectedVersion: expectedVersion as number }
}

export function changedSettingKeys(before: SettingsValues, after: SettingsValues): string[] {
  return [...SWITCH_KEYS, ...LIMIT_KEYS].filter((key) => before[key] !== after[key])
}

type UsageRow = {
  provider: "firecrawl" | "openai"
  status: "reserved" | "committed" | "released"
  estimated_cost_pence: number
  estimated_units: number
  actual_cost_pence: number | null
  actual_units: number | null
  usage_day: string
}

export type UsageSummary = {
  estimated: { cost_pence: number; firecrawl_credits_today: number; firecrawl_credits_month: number; ai_tokens_month: number }
  actual: { cost_pence: number; firecrawl_credits_today: number; firecrawl_credits_month: number; ai_tokens_month: number }
  pending_reservations: number
}

/** Estimated = every non-released reservation at its estimate; actual = committed rows at recorded cost. */
export function summariseUsage(rows: UsageRow[], today: string): UsageSummary {
  const zero = () => ({ cost_pence: 0, firecrawl_credits_today: 0, firecrawl_credits_month: 0, ai_tokens_month: 0 })
  const summary: UsageSummary = { estimated: zero(), actual: zero(), pending_reservations: 0 }
  for (const row of rows) {
    if (row.status === "released") continue
    if (row.status === "reserved") summary.pending_reservations += 1
    const add = (target: UsageSummary["estimated"], cost: number, units: number) => {
      target.cost_pence += cost
      if (row.provider === "firecrawl") {
        target.firecrawl_credits_month += units
        if (row.usage_day === today) target.firecrawl_credits_today += units
      } else target.ai_tokens_month += units
    }
    add(summary.estimated, row.estimated_cost_pence, row.estimated_units)
    if (row.status === "committed") add(summary.actual, row.actual_cost_pence ?? 0, row.actual_units ?? 0)
  }
  return summary
}

/** Future scan engine kill switch. Off unless explicitly "true"; the UI reports it, nothing requires it. */
export function automationEnvironment(env: Record<string, string | undefined> = process.env) {
  return {
    kill_switch_enabled: env.NATIONAL_AUTOMATION_ENABLED === "true",
    firecrawl_configured: Boolean(env.FIRECRAWL_API_KEY),
    openai_configured: Boolean(env.OPENAI_API_KEY),
    cron_configured: Boolean(env.CRON_SECRET),
  }
}
