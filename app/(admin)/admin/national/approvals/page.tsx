import type { Metadata } from "next"
import { ApprovalQueue } from "@/components/admin/national/approval-queue"

export const metadata: Metadata = { title: "Approval Queue | EatinOut Admin" }

export default function NationalApprovalsPage() {
  return <ApprovalQueue />
}
