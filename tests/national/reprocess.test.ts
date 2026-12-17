import { describe, expect, it, vi } from "vitest"
import {
  reprocessCandidate,
  type CandidateUpdate,
  type ReprocessCandidateRow,
  type ReprocessDeps,
  type ReprocessStore,
} from "@/lib/national/automation/reprocess"
import type { ManualScanResult } from "@/lib/national/automation/discovery"
import type { SourceScanSummary } from "@/lib/national/automation/scan-pipeline"

const CANDIDATE: ReprocessCandidateRow = {
  id: "c-1",
  brand_id: "b-1",
  source_id: "s-1",
  offer_key: "key-1",
  content_hash: "old-hash",
  review_status: "pending",
  matched_offer_id: null,
  automation_reasons: ["redemption_unconfirmed"],
}

function freshExtracted(redemptionUrl: string | null) {
  return {
    title: "2 for 1 mains",
    deal_label: null,
    description: "Two mains for the price of one",
    discount_percent: null,
    promotional_price: null,
    voucher_code: null,
    starts_on: null,
    ends_on: "2027-03-01",
    terms: "Dine in only",
    location_restrictions: null,
    eligible_customers: null,
    redemption_method: redemptionUrl ? ("link" as const) : null,
    redemption_url: redemptionUrl,
    unsupported_fields: [],
    missing_fields: [],
  }
}

function summary(overrides: Partial<SourceScanSummary> = {}): SourceScanSummary {
  return {
    outcome: "recorded",
    scanStatus: "changed",
    extractionStatus: "succeeded",
    errorCode: null,
    sourceScanId: "scan-9",
    candidatesNew: 0,
    candidatesChanged: 0,
    candidatesDuplicate: 0,
    reprocessMatch: {
      offer_key: "key-1",
      content_hash: "new-hash",
      matched_offer_id: null,
      extracted: freshExtracted("https://brand.example/offers/claim"),
      evidence: {},
    },
    ...overrides,
  } as unknown as SourceScanSummary
}

const completed = (s: SourceScanSummary): ManualScanResult => ({ status: "completed", sources: [s] }) as unknown as ManualScanResult

function makeDeps(opts: {
  candidate?: ReprocessCandidateRow | null
  scan?: ManualScanResult
  update?: "ok" | "conflict" | "duplicate_version"
  autoPublication?: boolean
  lifecycle?: boolean
  scheduled?: boolean
  restored?: { id: string } | null
} = {}) {
  const updates: { id: string; expectedHash: string; values: CandidateUpdate }[] = []
  const store: ReprocessStore = {
    loadCandidate: vi.fn(async () => (opts.candidate === undefined ? CANDIDATE : opts.candidate)),
    publicationSettings: vi.fn(async () => ({
      auto_publication_enabled: opts.autoPublication ?? false,
      auto_expiry_enabled: opts.lifecycle ?? false,
      scheduled_scanning_enabled: opts.scheduled ?? false,
    })),
    context: vi.fn(async () => ({
      source: { id: "s-1", brand_id: "b-1", url: "https://brand.example/offers", allowed_host: "brand.example", image_reuse_authorised: false },
      brand: { id: "b-1", name: "Brand", status: "active", logo_url: "https://brand.example/logo.png" },
    })) as unknown as ReprocessStore["context"],
    updatePending: vi.fn(async (id, expectedHash, values) => {
      updates.push({ id, expectedHash, values })
      return opts.update ?? "ok"
    }),
    findPending: vi.fn(async () => (opts.restored === undefined ? { id: "c-new" } : opts.restored)),
    prepareImage: vi.fn(async () => "https://cdn.example/art.png"),
  }
  const scan = vi.fn(async () => opts.scan ?? completed(summary()))
  const deps: ReprocessDeps = { store, scan, now: () => new Date("2026-12-08T12:00:00Z") }
  return { deps, store, scan, updates }
}

describe("reprocessCandidate", () => {
  it("re-extracts a pending candidate and updates it in place, guarded by its old hash", async () => {
    const { deps, scan, updates } = makeDeps()
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })

    expect(scan).toHaveBeenCalledWith("s-1", { offerKey: "key-1", contentHash: "old-hash", mode: "pending" })
    expect(out.result).toBe("updated")
    expect(out.steps).toMatchObject({ sourceFetched: true, freshExtraction: true, candidateUpdated: true, revalidated: true })
    expect(updates).toHaveLength(1)
    expect(updates[0].id).toBe("c-1")
    expect(updates[0].expectedHash).toBe("old-hash")
    expect(updates[0].values.content_hash).toBe("new-hash")
    expect(updates[0].values.automation_reasons).not.toContain("redemption_unconfirmed")
  })

  it("never publishes: reports auto publication being off as an outstanding requirement", async () => {
    const { deps } = makeDeps({ autoPublication: false })
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
    expect(out.outstanding).toContain("auto_publication_disabled")
  })

  it("reports a refresh, not an update, when the page is unchanged", async () => {
    const s = summary()
    ;(s as { reprocessMatch: { content_hash: string } }).reprocessMatch.content_hash = "old-hash"
    const { deps } = makeDeps({ scan: completed(s) })
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
    expect(out.result).toBe("revalidated")
    expect(out.steps.candidateUpdated).toBe(false)
    expect(out.steps.revalidated).toBe(true)
  })

  it("does not overwrite a candidate approved or rejected during the run", async () => {
    const { deps } = makeDeps({ update: "conflict" })
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
    expect(out.result).toBe("conflict")
    expect(out.steps.candidateUpdated).toBe(false)
  })

  it("keeps the candidate unchanged when the page cannot be read", async () => {
    const { deps, updates } = makeDeps({ scan: completed(summary({ scanStatus: "failed", errorCode: "http_500", reprocessMatch: null } as never)) })
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
    expect(out.result).toBe("fetch_failed")
    expect(out.steps.sourceFetched).toBe(false)
    expect(updates).toHaveLength(0)
  })

  it("keeps the candidate unchanged when fresh extraction fails", async () => {
    const { deps, updates } = makeDeps({
      scan: completed(summary({ extractionStatus: "failed", errorCode: "model_refused", reprocessMatch: null } as never)),
    })
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
    expect(out.result).toBe("extraction_failed")
    expect(out.steps).toMatchObject({ sourceFetched: true, freshExtraction: false })
    expect(updates).toHaveLength(0)
  })

  it("reports when the promotion is no longer on the page", async () => {
    const { deps, updates } = makeDeps({ scan: completed(summary({ reprocessMatch: null } as never)) })
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
    expect(out.result).toBe("not_matched")
    expect(updates).toHaveLength(0)
  })

  it("reports a busy or disabled scan without changing anything", async () => {
    const { deps, updates } = makeDeps({ scan: { status: "already_running" } as unknown as ManualScanResult })
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
    expect(out.result).toBe("scan_unavailable")
    expect(out.message).toMatch(/Another scan is running/)
    expect(updates).toHaveLength(0)
  })

  it("refuses when the candidate's review status no longer matches the action", async () => {
    const { deps, scan } = makeDeps({ candidate: { ...CANDIDATE, review_status: "approved" } })
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
    expect(out.result).toBe("not_eligible")
    expect(scan).not.toHaveBeenCalled()
  })

  it("restores a rejected candidate as a new pending one when the page changed", async () => {
    const { deps, updates } = makeDeps({ candidate: { ...CANDIDATE, review_status: "rejected" } })
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "rejected" })
    expect(out.result).toBe("restored")
    expect(out.candidateId).toBe("c-new")
    expect(updates).toHaveLength(1)
    expect(updates[0].id).toBe("c-new")
    expect(updates[0].values.extracted).toBeUndefined()
  })

  it("does not restore a rejected candidate when the page shows the same rejected version", async () => {
    const s = summary()
    ;(s as { reprocessMatch: { content_hash: string } }).reprocessMatch.content_hash = "old-hash"
    const { deps, updates } = makeDeps({ candidate: { ...CANDIDATE, review_status: "rejected" }, scan: completed(s) })
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "rejected" })
    expect(out.result).toBe("unchanged_rejected")
    expect(updates).toHaveLength(0)
  })

  describe("dates under live settings: lifecycle ON, scheduled ON, auto publication OFF", () => {
    const live = { lifecycle: true, scheduled: true, autoPublication: false }
    const undated = () => {
      const s = summary()
      const match = (s as unknown as { reprocessMatch: { extracted: Record<string, unknown> } }).reprocessMatch
      match.extracted = { ...match.extracted, starts_on: null, ends_on: null }
      return completed(s)
    }

    it("does not block a candidate with no expiry date (PizzaExpress regression)", async () => {
      const { deps, updates } = makeDeps({ ...live, scan: undated() })
      const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
      expect(out.result).toBe("updated")
      expect(out.outstanding).not.toContain("expiry_not_established")
      expect(updates[0].values.automation_reasons).not.toContain("expiry_not_established")
      // Publication itself is still off, which is the only remaining requirement.
      expect(out.outstanding).toEqual(["auto_publication_disabled"])
    })

    it("still blocks a known expired offer", async () => {
      const s = summary()
      const match = (s as unknown as { reprocessMatch: { extracted: Record<string, unknown> } }).reprocessMatch
      match.extracted = { ...match.extracted, ends_on: "2026-11-30" }
      const { deps } = makeDeps({ ...live, scan: completed(s) })
      const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
      expect(out.outstanding).toContain("expired")
    })

    it("requires an expiry when scheduled scanning is off", async () => {
      const { deps } = makeDeps({ ...live, scheduled: false, scan: undated() })
      const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
      expect(out.outstanding).toContain("expiry_not_established")
    })

    it("requires an expiry when lifecycle monitoring is off", async () => {
      const { deps } = makeDeps({ ...live, lifecycle: false, scan: undated() })
      const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "pending" })
      expect(out.outstanding).toContain("expiry_not_established")
    })
  })

  it("does not create a candidate for a version that was already reviewed", async () => {
    const { deps, updates } = makeDeps({ candidate: { ...CANDIDATE, review_status: "rejected" }, restored: null })
    const out = await reprocessCandidate(deps, { candidateId: "c-1", mode: "rejected" })
    expect(out.result).toBe("already_reviewed_version")
    expect(updates).toHaveLength(0)
  })
})
