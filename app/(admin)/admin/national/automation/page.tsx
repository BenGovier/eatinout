import type { Metadata } from "next"
import { AutomationSettingsForm } from "@/components/admin/national/automation-settings-form"
import { ClassificationBackfillCard } from "@/components/admin/national/classification-backfill-card"

export const metadata: Metadata = { title: "Automation Settings | EatinOut Admin" }

export default function NationalAutomationPage() {
  return (
    <div className="flex flex-col gap-6">
      <AutomationSettingsForm />
      <ClassificationBackfillCard />
    </div>
  )
}
