import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

const DESCRIPTIONS: Record<string, string> = {
  RESEND_API_KEY: "Existing shared Resend team key that sends EatinOut emails. Support replies are sent with it.",
  RESEND_INBOUND_API_KEY:
    "API key from the separate EatinOut Resend team that receives support mail. Must differ from RESEND_API_KEY.",
  RESEND_WEBHOOK_SECRET:
    "Signing secret of the EatinOut team's webhook pointing at /api/webhooks/resend, subscribed to email.received.",
  SUPPORT_INBOUND_ADDRESS: "The Resend inbound address that receives the copies redirected from info@eatinout.com.",
  SUPPORT_INBOX_ENABLED: "Set to true once everything else is in place.",
  SUPABASE_SERVICE_ROLE_KEY: "Server-side Supabase key used to read and write the support tables.",
  NEXT_PUBLIC_SUPABASE_URL: "Supabase project URL.",
  JWT_SECRET: "Secret used to verify admin sessions.",
  DATABASE_MIGRATION: "Run supabase/migrations/20261203120000_support_inbox.sql in this environment's database.",
}

export function SetupNotice({ missing }: { missing: string[] }) {
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>Support Inbox is not active yet</CardTitle>
        <CardDescription className="leading-relaxed">
          No email is received or sent until all of the following are configured. Nothing else in the admin portal is affected.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-3">
          {missing.map((name) => (
            <li key={name} className="flex flex-col gap-1 rounded-md border p-3">
              <code className="font-mono text-sm font-semibold">{name}</code>
              <span className="text-sm leading-relaxed text-muted-foreground">{DESCRIPTIONS[name] ?? "Required setting."}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
