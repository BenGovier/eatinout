import type { NextRequest } from "next/server"
import { z } from "zod"
import { authorise, defaultDb, json, readJson, type AutomationDeps } from "@/lib/national/automation/handlers"
import {
  canDelete,
  confirmOfferReview,
  deleteBrand,
  loadDeletionBlockers,
  loadReviewDashboard,
  resolveAdminTask,
} from "./merchant-management"

const ID = z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/)
const UUID = z.string().uuid()
const NOT_INSTALLED = { success: false, code: "not_installed", message: "The merchant management update is not installed yet." }

export async function handleReviewDashboard(req: NextRequest, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  const db = await (deps.getDb ?? defaultDb)()
  try {
    const dashboard = await loadReviewDashboard(db, (deps.now ?? (() => new Date()))())
    return json({ success: true, ...dashboard })
  } catch (error) {
    console.error("[national-review] dashboard_failed", { message: error instanceof Error ? error.message.slice(0, 200) : "unknown" })
    return json({ success: false, message: "Failed to load the review dashboard" }, 500)
  }
}

export async function handleConfirmReview(req: NextRequest, brandId: string, offerId: string, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!ID.safeParse(brandId).success || !ID.safeParse(offerId).success) {
    return json({ success: false, message: "Offer not found" }, 404)
  }
  const db = await (deps.getDb ?? defaultDb)()
  const owner = await db.from("national_offers").select("id").eq("id", offerId).eq("brand_id", brandId).maybeSingle()
  if (owner.error) return json({ success: false, message: "Failed to confirm the review" }, 500)
  if (!owner.data) return json({ success: false, message: "Offer not found" }, 404)

  try {
    const result = await confirmOfferReview(db, offerId, auth.adminId)
    switch (result.status) {
      case "renewed":
        return json({
          success: true,
          reviewDueAt: result.reviewDueAt,
          publicationStatus: result.publicationStatus,
          message: "Confirmed for another seven days.",
        })
      case "has_confirmed_expiry":
        return json({ success: false, code: result.status, message: "This offer has a confirmed end date, so it does not need a review." }, 409)
      case "archived":
        return json({ success: false, code: result.status, message: "Archived offers cannot be confirmed." }, 409)
      case "merchant_inactive":
        return json({ success: false, code: result.status, message: "This merchant is not active, so its offers cannot be confirmed." }, 409)
      case "not_ready":
        return json({ success: false, code: result.status, message: "This offer no longer meets the publication requirements. Edit it before confirming." }, 409)
      case "not_installed":
        return json(NOT_INSTALLED, 503)
      default:
        return json({ success: false, message: "Offer not found" }, 404)
    }
  } catch (error) {
    console.error("[national-review] confirm_failed", { offer_id: offerId, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" })
    return json({ success: false, message: "Failed to confirm the review" }, 500)
  }
}

export async function handleResolveTask(req: NextRequest, taskId: string, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!UUID.safeParse(taskId).success) return json({ success: false, message: "Task not found" }, 404)
  const db = await (deps.getDb ?? defaultDb)()
  try {
    const result = await resolveAdminTask(db, taskId, auth.adminId)
    if (result === "not_installed") return json(NOT_INSTALLED, 503)
    if (result === "not_found") return json({ success: false, message: "Task not found or already resolved" }, 404)
    return json({ success: true, message: "Marked as handled." })
  } catch (error) {
    console.error("[national-review] resolve_failed", { task_id: taskId, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" })
    return json({ success: false, message: "Failed to resolve the task" }, 500)
  }
}

export async function handleDeletionCheck(req: NextRequest, brandId: string, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!ID.safeParse(brandId).success) return json({ success: false, message: "Brand not found" }, 404)
  const db = await (deps.getDb ?? defaultDb)()
  try {
    const result = await loadDeletionBlockers(db, brandId)
    if (result.status === "not_installed") return json(NOT_INSTALLED, 503)
    return json({ success: true, blockers: result.blockers, canDelete: canDelete(result.blockers) })
  } catch (error) {
    console.error("[national-review] deletion_check_failed", { brand_id: brandId, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" })
    return json({ success: false, message: "Failed to check whether this merchant can be deleted" }, 500)
  }
}

const DeleteBody = z.object({ confirm_name: z.string().min(1).max(200) }).strict()

export async function handleDeleteBrand(req: NextRequest, brandId: string, deps: AutomationDeps = {}) {
  const auth = await authorise(req)
  if ("response" in auth) return auth.response
  if (!ID.safeParse(brandId).success) return json({ success: false, message: "Brand not found" }, 404)
  const parsed = DeleteBody.safeParse(await readJson(req))
  if (!parsed.success) return json({ success: false, message: "Type the merchant name to confirm deletion." }, 400)
  const db = await (deps.getDb ?? defaultDb)()
  try {
    const result = await deleteBrand(db, brandId, auth.adminId, parsed.data.confirm_name)
    switch (result.status) {
      case "deleted":
        return json({ success: true, message: "Merchant deleted." })
      case "has_history":
        return json(
          {
            success: false,
            code: "has_history",
            blockers: result.blockers,
            message: "This merchant has published offers, claims or tracking history. Archive it instead.",
          },
          409,
        )
      case "confirmation_mismatch":
        return json({ success: false, code: result.status, message: "The name you typed does not match this merchant." }, 400)
      case "not_installed":
        return json(NOT_INSTALLED, 503)
      default:
        return json({ success: false, message: "Brand not found" }, 404)
    }
  } catch (error) {
    console.error("[national-review] delete_failed", { brand_id: brandId, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" })
    return json({ success: false, message: "Failed to delete the merchant" }, 500)
  }
}
