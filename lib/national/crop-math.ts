/**
 * Shared crop geometry for merchant images. The client and the server use the same rules, so the crop an
 * administrator sees is exactly the crop the server produces.
 *
 *   cover   - zoom 1 shows the largest region of the image that fills the frame (main image, never padded).
 *   contain - zoom 1 shows the whole image inside the frame; zooming out below 1 adds transparent padding (logo).
 */
export type CropMode = "cover" | "contain"

export type CropSpec = {
  aspect: number
  mode: CropMode
  minZoom: number
  maxZoom: number
  /** Smallest crop width, in source pixels, the zoom may reach. */
  minCropWidth: number
  outputWidth: number
  outputHeight: number
}

/** The centre is in source pixels. */
export type CropView = { zoom: number; centerX: number; centerY: number }

export type CropRect = { left: number; top: number; width: number; height: number }

export const MAIN_IMAGE_SPEC: CropSpec = {
  aspect: 16 / 9,
  mode: "cover",
  minZoom: 1,
  maxZoom: 5,
  minCropWidth: 1200,
  outputWidth: 1600,
  outputHeight: 900,
}

export const MAIN_IMAGE_SMALL = { width: 800, height: 450 }
export const MAIN_IMAGE_MIN = { width: 1200, height: 675 }

export const LOGO_SPEC: CropSpec = {
  aspect: 1,
  mode: "contain",
  minZoom: 0.6,
  maxZoom: 8,
  minCropWidth: 64,
  outputWidth: 512,
  outputHeight: 512,
}

/** The logo safe area: everything inside this inset stays visible in every place the logo is shown. */
export const LOGO_SAFE_INSET = 0.04

export function baseCropWidth(spec: CropSpec, sourceWidth: number, sourceHeight: number) {
  return spec.mode === "cover"
    ? Math.min(sourceWidth, sourceHeight * spec.aspect)
    : Math.max(sourceWidth, sourceHeight * spec.aspect)
}

export function maxZoomFor(spec: CropSpec, sourceWidth: number, sourceHeight: number) {
  const byResolution = baseCropWidth(spec, sourceWidth, sourceHeight) / spec.minCropWidth
  return Math.max(1, Math.min(spec.maxZoom, byResolution))
}

export function initialCropView(sourceWidth: number, sourceHeight: number): CropView {
  return { zoom: 1, centerX: sourceWidth / 2, centerY: sourceHeight / 2 }
}

function clampAxis(center: number, cropSize: number, sourceSize: number) {
  // When the crop is smaller than the image, it stays inside the image. When it is larger (padding),
  // the image stays inside the crop.
  const low = Math.min(cropSize / 2, sourceSize - cropSize / 2)
  const high = Math.max(cropSize / 2, sourceSize - cropSize / 2)
  return Math.min(high, Math.max(low, center))
}

export function clampCropView(spec: CropSpec, view: CropView, sourceWidth: number, sourceHeight: number): CropView {
  const zoom = Math.min(maxZoomFor(spec, sourceWidth, sourceHeight), Math.max(spec.minZoom, view.zoom))
  const width = baseCropWidth(spec, sourceWidth, sourceHeight) / zoom
  const height = width / spec.aspect
  return {
    zoom,
    centerX: clampAxis(view.centerX, width, sourceWidth),
    centerY: clampAxis(view.centerY, height, sourceHeight),
  }
}

/** Exact (fractional) crop, used for on-screen rendering. */
export function exactCrop(spec: CropSpec, view: CropView, sourceWidth: number, sourceHeight: number): CropRect {
  const clamped = clampCropView(spec, view, sourceWidth, sourceHeight)
  const width = baseCropWidth(spec, sourceWidth, sourceHeight) / clamped.zoom
  const height = width / spec.aspect
  return { left: clamped.centerX - width / 2, top: clamped.centerY - height / 2, width, height }
}

/** Integer crop sent to the server. A cover crop always stays inside the image; a contain crop may extend past it. */
export function cropRectFor(spec: CropSpec, view: CropView, sourceWidth: number, sourceHeight: number): CropRect {
  const exact = exactCrop(spec, view, sourceWidth, sourceHeight)
  if (spec.mode === "cover") {
    const width = Math.min(sourceWidth, Math.max(1, Math.round(exact.width)))
    const height = Math.min(sourceHeight, Math.max(1, Math.round(width / spec.aspect)))
    return {
      width,
      height,
      left: Math.min(sourceWidth - width, Math.max(0, Math.round(exact.left))),
      top: Math.min(sourceHeight - height, Math.max(0, Math.round(exact.top))),
    }
  }
  const width = Math.max(1, Math.round(exact.width))
  return { width, height: Math.max(1, Math.round(width / spec.aspect)), left: Math.round(exact.left), top: Math.round(exact.top) }
}

export type CropCheck = { ok: true; rect: CropRect } | { ok: false; message: string }

export function parseCropRect(value: unknown): CropRect | null {
  if (typeof value !== "string" || value.length > 300) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== "object") return null
  const { left, top, width, height } = parsed as Record<string, unknown>
  const values = [left, top, width, height]
  if (!values.every((v) => typeof v === "number" && Number.isInteger(v) && Math.abs(v) <= 100_000)) return null
  return { left, top, width, height } as CropRect
}

/** Server-side validation of a crop against the upright source dimensions. */
export function validateCrop(spec: CropSpec, rect: CropRect, sourceWidth: number, sourceHeight: number): CropCheck {
  if (rect.width < 1 || rect.height < 1) return { ok: false, message: "The crop is empty." }
  const expectedHeight = rect.width / spec.aspect
  if (Math.abs(rect.height - expectedHeight) > 1.5) return { ok: false, message: "The crop has the wrong shape." }

  if (spec.mode === "cover") {
    const inside =
      rect.left >= 0 && rect.top >= 0 && rect.left + rect.width <= sourceWidth && rect.top + rect.height <= sourceHeight
    if (!inside) return { ok: false, message: "The crop must stay inside the image." }
    if (rect.width < spec.minCropWidth) {
      return { ok: false, message: `The cropped area must be at least ${spec.minCropWidth} pixels wide. Zoom out or use a larger image.` }
    }
    return { ok: true, rect }
  }

  const maxWidth = (baseCropWidth(spec, sourceWidth, sourceHeight) / spec.minZoom) * 1.01 + 2
  if (rect.width > maxWidth) return { ok: false, message: "The crop is zoomed out too far." }
  if (rect.width < Math.min(spec.minCropWidth, baseCropWidth(spec, sourceWidth, sourceHeight)) - 1) {
    return { ok: false, message: "The crop is zoomed in too far." }
  }
  const overlaps =
    rect.left < sourceWidth && rect.top < sourceHeight && rect.left + rect.width > 0 && rect.top + rect.height > 0
  if (!overlaps) return { ok: false, message: "The crop does not include the image." }
  return { ok: true, rect }
}

/** CSS placement (percentages of the frame) that renders a crop of an image into its frame. */
export function cropImageStyle(crop: CropRect, sourceWidth: number, sourceHeight: number) {
  return {
    width: `${(sourceWidth / crop.width) * 100}%`,
    height: `${(sourceHeight / crop.height) * 100}%`,
    left: `${(-crop.left / crop.width) * 100}%`,
    top: `${(-crop.top / crop.height) * 100}%`,
  }
}
