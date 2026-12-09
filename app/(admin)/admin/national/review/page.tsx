import type { Metadata } from "next"
import { ReviewDashboard } from "@/components/admin/national/review-dashboard"

export const metadata: Metadata = { title: "Review | EatinOut Admin" }

export default function NationalReviewPage() {
  return <ReviewDashboard />
}
