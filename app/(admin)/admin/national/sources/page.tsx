import type { Metadata } from "next"
import { SourceManager } from "@/components/admin/national/source-manager"

export const metadata: Metadata = { title: "Source Manager | EatinOut Admin" }

export default function NationalSourcesPage() {
  return <SourceManager />
}
