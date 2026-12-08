import type { Metadata } from "next"
import { OfferDiscovery } from "@/components/admin/national/offer-discovery"

export const metadata: Metadata = { title: "Offer Discovery | EatinOut Admin" }

export default function NationalDiscoveryPage() {
  return <OfferDiscovery />
}
