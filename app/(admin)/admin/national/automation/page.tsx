import type { Metadata } from "next"
import { AutomationSettingsForm } from "@/components/admin/national/automation-settings-form"

export const metadata: Metadata = { title: "Automation Settings | EatinOut Admin" }

export default function NationalAutomationPage() {
  return <AutomationSettingsForm />
}
