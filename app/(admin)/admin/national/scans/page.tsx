import type { Metadata } from "next"
import { ScanHistory } from "@/components/admin/national/scan-history"

export const metadata: Metadata = { title: "Scan History | EatinOut Admin" }

export default function NationalScanHistoryPage() {
  return <ScanHistory />
}
