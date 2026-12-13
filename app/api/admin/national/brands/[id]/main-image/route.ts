import { withAdminRoute } from "@/lib/admin/with-admin-route"
import { randomUUID } from "node:crypto"
import { NextResponse, type NextRequest } from "next/server"
import supabaseAdmin from "@/lib/supabase/admin"
import { verifyAdminToken } from "@/lib/auth-admin"
import { LogoValidationError, MAX_MAIN_IMAGE_BYTES, processMerchantMainImage } from "@/lib/national/image-processing"
import { parseCropRect } from "@/lib/national/crop-math"
import {
  MAIN_IMAGE_COLUMNS,
  findAutomaticMainImage,
  refreshAutomaticMainImage,
  toMainImageState,
  type MainImageRow,
} from "@/lib/national/merchant-main-image"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" }
const MAX_ID_LENGTH = 200
const MAX_REQUEST_BYTES = MAX_MAIN_IMAGE_BYTES + 64 * 1024
const STORAGE_PREFIX = "national/brand-main-images"
const UNDEFINED_COLUMN = "42703"
const NOT_READY_MESSAGE = "Main images are not available yet. The merchant pages database update has not been applied."

type RouteContext = { params: Promise<{ id: string }> }
type BrandRow = MainImageRow & { id: string }

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS })
}

function adminFailureResponse(message: string | undefined) {
  const isForbidden = message === "Unauthorized - Not an admin"
  return json({ success: false, message: isForbidden ? "Forbidden" : "Unauthorized" }, isForbidden ? 403 : 401)
}

function isValidId(id: string) {
  return id.length > 0 && id.length <= MAX_ID_LENGTH && /^[A-Za-z0-9_-]+$/.test(id)
}

function storageBucket() {
  return (process.env.SUPABASE_STORAGE_BUCKET || "eatinout-staging-storage").trim()
}

async function authorise(req: NextRequest, params: RouteContext["params"]) {
  const adminCheck = await verifyAdminToken(req)
  if (!adminCheck.success || !adminCheck.userId) return { response: adminFailureResponse(adminCheck.message) }
  const { id } = await params
  if (!isValidId(id)) return { response: json({ success: false, message: "Brand not found" }, 404) }
  return { adminUserId: String(adminCheck.userId), id }
}

async function loadBrand(id: string) {
  const { data, error } = await supabaseAdmin
    .from("national_brands")
    .select(`id, ${MAIN_IMAGE_COLUMNS}`)
    .eq("id", id)
    .maybeSingle<BrandRow>()
  if (error?.code === UNDEFINED_COLUMN) return { response: json({ success: false, message: NOT_READY_MESSAGE }, 409) }
  if (error) {
    console.error("Error loading national brand main image:", error)
    return { response: json({ success: false, message: "Failed to load the main image" }, 500) }
  }
  if (!data) return { response: json({ success: false, message: "Brand not found" }, 404) }
  return { brand: data }
}

async function stateResponse(brand: BrandRow, extra: Record<string, unknown> = {}) {
  const automatic = await findAutomaticMainImage(supabaseAdmin, brand.id).catch(() => null)
  return json({
    success: true,
    mainImage: toMainImageState(brand),
    automaticAvailable: Boolean(automatic),
    ...extra,
  })
}

async function audit(entry: {
  actor: string
  brandId: string
  action: string
  before: Record<string, unknown>
  after: Record<string, unknown>
}) {
  const { error } = await supabaseAdmin.from("national_admin_audit_logs").insert({
    actor_user_id: entry.actor,
    action: entry.action,
    entity_type: "national_brand",
    entity_id: entry.brandId,
    changed_fields: ["main_image_url"],
    before_summary: entry.before,
    after_summary: entry.after,
  })
  if (error) console.error(`Audit log failed for ${entry.action} on national brand ${entry.brandId}:`, error)
  return !error
}

async function GET_handler(req: NextRequest, { params }: RouteContext) {
  try {
    const auth = await authorise(req, params)
    if ("response" in auth) return auth.response
    const loaded = await loadBrand(auth.id)
    if ("response" in loaded) return loaded.response
    return stateResponse(loaded.brand)
  } catch (error) {
    console.error("Error loading national brand main image:", error)
    return json({ success: false, message: "Failed to load the main image" }, 500)
  }
}

/** Uploads a cropped main image. It is locked, so automation never replaces it. */
async function POST_handler(req: NextRequest, { params }: RouteContext) {
  try {
    const auth = await authorise(req, params)
    if ("response" in auth) return auth.response

    const declaredLength = Number(req.headers.get("content-length") ?? "0")
    if (declaredLength > MAX_REQUEST_BYTES) {
      return json({ success: false, message: "Main images must be 10 MB or smaller." }, 413)
    }

    const loaded = await loadBrand(auth.id)
    if ("response" in loaded) return loaded.response
    const before = loaded.brand

    const formData = await req.formData().catch(() => null)
    const file = formData?.get("file")
    if (!file || typeof file === "string") return json({ success: false, message: "Choose an image file to upload." }, 400)
    if (file.size > MAX_MAIN_IMAGE_BYTES) return json({ success: false, message: "Main images must be 10 MB or smaller." }, 413)
    const crop = parseCropRect(formData?.get("crop"))
    if (!crop) return json({ success: false, message: "The crop could not be read. Please try again." }, 400)

    const processed = await processMerchantMainImage(Buffer.from(await file.arrayBuffer()), crop)

    const bucket = storageBucket()
    const key = randomUUID()
    const largePath = `${STORAGE_PREFIX}/${before.id}/${key}.webp`
    const smallPath = `${STORAGE_PREFIX}/${before.id}/${key}-small.webp`
    const upload = (path: string, buffer: Buffer) =>
      supabaseAdmin.storage.from(bucket).upload(path, buffer, {
        contentType: "image/webp",
        cacheControl: "31536000",
        upsert: false,
      })
    const [largeUpload, smallUpload] = await Promise.all([
      upload(largePath, processed.large.buffer),
      upload(smallPath, processed.small.buffer),
    ])
    const removeUploads = async () => {
      const { error } = await supabaseAdmin.storage.from(bucket).remove([largePath, smallPath])
      if (error) console.error("Failed to remove orphaned national brand main image:", error)
    }
    if (largeUpload.error || smallUpload.error) {
      console.error("Error storing national brand main image:", largeUpload.error ?? smallUpload.error)
      await removeUploads()
      return json({ success: false, message: "Failed to store the image. Please try again." }, 500)
    }

    const largeUrl = supabaseAdmin.storage.from(bucket).getPublicUrl(largePath).data.publicUrl
    const smallUrl = supabaseAdmin.storage.from(bucket).getPublicUrl(smallPath).data.publicUrl
    const now = new Date().toISOString()

    const { data: updated, error: updateError } = await supabaseAdmin
      .from("national_brands")
      .update({
        main_image_url: largeUrl,
        main_image_small_url: smallUrl,
        main_image_source: "manual",
        main_image_locked: true,
        main_image_automation_image_id: null,
        main_image_width: processed.large.width,
        main_image_height: processed.large.height,
        main_image_bytes: processed.large.bytes,
        main_image_updated_at: now,
        main_image_updated_by: auth.adminUserId,
        updated_by: auth.adminUserId,
        updated_at: now,
      })
      .eq("id", before.id)
      .select(`id, ${MAIN_IMAGE_COLUMNS}`)
      .maybeSingle<BrandRow>()
    if (updateError || !updated) {
      if (updateError) console.error("Error saving national brand main image:", updateError)
      await removeUploads()
      return json({ success: false, message: "Failed to save the image. Nothing was changed." }, 500)
    }

    const auditLogged = await audit({
      actor: auth.adminUserId,
      brandId: before.id,
      action: "brand.main_image_uploaded",
      before: { source: before.main_image_source, has_image: Boolean(before.main_image_url) },
      after: {
        source: "manual",
        width: processed.large.width,
        height: processed.large.height,
        bytes: processed.large.bytes,
        small_bytes: processed.small.bytes,
        original_bytes: processed.originalBytes,
        crop,
      },
    })

    return stateResponse(updated, {
      auditLogged,
      upload: {
        width: processed.large.width,
        height: processed.large.height,
        bytes: processed.large.bytes,
        smallBytes: processed.small.bytes,
        originalBytes: processed.originalBytes,
      },
      message: auditLogged ? "Main image saved." : "Main image saved, but the audit log entry could not be recorded.",
    })
  } catch (error) {
    if (error instanceof LogoValidationError) return json({ success: false, message: error.message }, error.status)
    console.error("Error uploading national brand main image:", error)
    return json({ success: false, message: "An error occurred while uploading the image." }, 500)
  }
}

/** Removes the manual image and hands the main image back to automatic selection. */
async function DELETE_handler(req: NextRequest, { params }: RouteContext) {
  try {
    const auth = await authorise(req, params)
    if ("response" in auth) return auth.response
    const loaded = await loadBrand(auth.id)
    if ("response" in loaded) return loaded.response
    const before = loaded.brand

    const now = new Date().toISOString()
    const { error: unlockError } = await supabaseAdmin
      .from("national_brands")
      .update({
        main_image_url: null,
        main_image_small_url: null,
        main_image_source: null,
        main_image_locked: false,
        main_image_automation_image_id: null,
        main_image_width: null,
        main_image_height: null,
        main_image_bytes: null,
        main_image_updated_at: now,
        main_image_updated_by: auth.adminUserId,
        updated_by: auth.adminUserId,
        updated_at: now,
      })
      .eq("id", before.id)
    if (unlockError) {
      console.error("Error restoring automatic main image:", unlockError)
      return json({ success: false, message: "Failed to restore automatic selection. Nothing was changed." }, 500)
    }

    const refreshed = await refreshAutomaticMainImage(supabaseAdmin, before.id)
    const reloaded = await loadBrand(before.id)
    if ("response" in reloaded) return reloaded.response

    const auditLogged = await audit({
      actor: auth.adminUserId,
      brandId: before.id,
      action: "brand.main_image_automatic_restored",
      before: { source: before.main_image_source, has_image: Boolean(before.main_image_url) },
      after: { source: reloaded.brand.main_image_source, has_image: Boolean(reloaded.brand.main_image_url) },
    })

    return stateResponse(reloaded.brand, {
      auditLogged,
      message:
        refreshed.status === "selected"
          ? "Automatic selection restored. The newest image from a live offer is now shown."
          : "Automatic selection restored. No live offer has an authorised image yet, so the merchant shows the plain card for now.",
    })
  } catch (error) {
    console.error("Error restoring automatic main image:", error)
    return json({ success: false, message: "An error occurred while restoring automatic selection." }, 500)
  }
}

export const GET = withAdminRoute(GET_handler)
export const POST = withAdminRoute(POST_handler)
export const DELETE = withAdminRoute(DELETE_handler)
