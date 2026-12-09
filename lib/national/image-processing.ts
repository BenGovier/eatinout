import sharp from "sharp"
import {
  LOGO_SPEC,
  MAIN_IMAGE_MIN,
  MAIN_IMAGE_SMALL,
  MAIN_IMAGE_SPEC,
  validateCrop,
  type CropRect,
} from "@/lib/national/crop-math"

export const MAX_LOGO_BYTES = 4 * 1024 * 1024
export const MAX_LOGO_PIXELS = 40_000_000
export const MAX_LOGO_DIMENSION = 1024

export type LogoFormat = "png" | "webp"

export type ProcessedLogo = {
  buffer: Buffer
  format: LogoFormat
  contentType: "image/png" | "image/webp"
  extension: "png" | "webp"
  width: number
  height: number
  bytes: number
  sourceFormat: SourceFormat
  hasAlpha: boolean
}

type SourceFormat = "png" | "jpeg" | "webp"

export class LogoValidationError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = "LogoValidationError"
    this.status = status
  }
}

function startsWith(buffer: Buffer, bytes: number[], offset = 0) {
  if (buffer.length < offset + bytes.length) return false
  return bytes.every((byte, index) => buffer[offset + index] === byte)
}

// Signature sniffing happens before sharp sees the data, so SVG, GIF, HEIC and
// anything else is rejected without being parsed.
function sniffFormat(buffer: Buffer): SourceFormat | null {
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png"
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return "jpeg"
  if (startsWith(buffer, [0x52, 0x49, 0x46, 0x46]) && startsWith(buffer, [0x57, 0x45, 0x42, 0x50], 8)) return "webp"
  return null
}

// libvips decodes only the first frame of an APNG, so animated PNGs are detected
// by looking for an acTL chunk ahead of the first IDAT chunk.
function isAnimatedPng(buffer: Buffer) {
  let offset = 8
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString("latin1", offset + 4, offset + 8)
    if (type === "acTL") return true
    if (type === "IDAT" || type === "IEND") return false
    offset += 12 + length
  }
  return false
}

export async function processBrandLogo(input: Buffer): Promise<ProcessedLogo> {
  if (input.length === 0) throw new LogoValidationError("The file is empty.")
  if (input.length > MAX_LOGO_BYTES) throw new LogoValidationError("Logos must be 4 MB or smaller.", 413)

  const sniffed = sniffFormat(input)
  if (!sniffed) throw new LogoValidationError("Only PNG, JPEG and WebP images are accepted.", 415)
  if (sniffed === "png" && isAnimatedPng(input)) {
    throw new LogoValidationError("Animated images are not accepted.")
  }

  let metadata: sharp.Metadata
  try {
    metadata = await sharp(input, { limitInputPixels: MAX_LOGO_PIXELS, pages: -1 }).metadata()
  } catch {
    throw new LogoValidationError("The image could not be read. It may be corrupt or too large.")
  }

  if (metadata.format !== sniffed) {
    throw new LogoValidationError("The file contents do not match a supported image format.", 415)
  }
  if ((metadata.pages ?? 1) > 1) throw new LogoValidationError("Animated or multi-frame images are not accepted.")

  const width = metadata.width ?? 0
  const height = metadata.height ?? 0
  if (!width || !height) throw new LogoValidationError("The image has no readable dimensions.")
  if (width * height > MAX_LOGO_PIXELS) {
    throw new LogoValidationError("Images must be 40 megapixels or smaller.")
  }

  const hasAlpha = Boolean(metadata.hasAlpha)

  // rotate() applies EXIF orientation first so the 1024px cap is measured on the
  // upright image. fit "inside" scales proportionally (never crops or stretches),
  // and withoutEnlargement leaves smaller logos at their original size. No extract
  // or flatten is applied, so transparency is kept. keepIccProfile() keeps the
  // embedded colour profile while other metadata (EXIF, GPS) is stripped.
  const base = () =>
    sharp(input, { limitInputPixels: MAX_LOGO_PIXELS })
      .rotate()
      .resize({
        width: MAX_LOGO_DIMENSION,
        height: MAX_LOGO_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .keepIccProfile()

  let candidates: { buffer: Buffer; info: sharp.OutputInfo; format: LogoFormat }[]
  try {
    const [png, webp] = await Promise.all([
      base()
        .png({ compressionLevel: 9, adaptiveFiltering: true, palette: false })
        .toBuffer({ resolveWithObject: true }),
      base().webp({ lossless: true, effort: 6, alphaQuality: 100 }).toBuffer({ resolveWithObject: true }),
    ])
    candidates = [
      { buffer: png.data, info: png.info, format: "png" },
      { buffer: webp.data, info: webp.info, format: "webp" },
    ]
  } catch {
    throw new LogoValidationError("The image could not be processed.")
  }

  const validCandidates = candidates.filter(
    ({ buffer, info }) =>
      buffer.length > 0 &&
      info.width > 0 &&
      info.height > 0 &&
      Math.max(info.width, info.height) <= MAX_LOGO_DIMENSION,
  )
  if (validCandidates.length === 0) throw new LogoValidationError("The image could not be processed.")

  const best = validCandidates.reduce((smallest, candidate) =>
    candidate.buffer.length < smallest.buffer.length ? candidate : smallest,
  )

  return {
    buffer: best.buffer,
    format: best.format,
    contentType: best.format === "png" ? "image/png" : "image/webp",
    extension: best.format,
    width: best.info.width,
    height: best.info.height,
    bytes: best.buffer.length,
    sourceFormat: sniffed,
    hasAlpha,
  }
}

export const MAX_MAIN_IMAGE_BYTES = 10 * 1024 * 1024
const MAIN_IMAGE_TARGET_BYTES = 300 * 1024
const MAIN_IMAGE_SMALL_TARGET_BYTES = 90 * 1024
const WEBP_QUALITIES = [82, 76, 70, 64, 58, 52]

type UprightImage = { width: number; height: number; sourceFormat: SourceFormat; hasAlpha: boolean }

/**
 * Validates an upload and returns its upright dimensions (after EXIF orientation), which is the coordinate
 * space the browser shows the administrator and therefore the space crops are expressed in.
 */
export async function readUploadedImage(input: Buffer, maxBytes: number, sizeLabel: string): Promise<UprightImage> {
  if (input.length === 0) throw new LogoValidationError("The file is empty.")
  if (input.length > maxBytes) throw new LogoValidationError(`Images must be ${sizeLabel} or smaller.`, 413)

  const sniffed = sniffFormat(input)
  if (!sniffed) throw new LogoValidationError("Only PNG, JPEG and WebP images are accepted.", 415)
  if (sniffed === "png" && isAnimatedPng(input)) throw new LogoValidationError("Animated images are not accepted.")

  let metadata: sharp.Metadata
  try {
    metadata = await sharp(input, { limitInputPixels: MAX_LOGO_PIXELS, pages: -1 }).metadata()
  } catch {
    throw new LogoValidationError("The image could not be read. It may be corrupt or too large.")
  }
  if (metadata.format !== sniffed) {
    throw new LogoValidationError("The file contents do not match a supported image format.", 415)
  }
  if ((metadata.pages ?? 1) > 1) throw new LogoValidationError("Animated or multi-frame images are not accepted.")

  const rawWidth = metadata.width ?? 0
  const rawHeight = metadata.height ?? 0
  if (!rawWidth || !rawHeight) throw new LogoValidationError("The image has no readable dimensions.")
  if (rawWidth * rawHeight > MAX_LOGO_PIXELS) throw new LogoValidationError("Images must be 40 megapixels or smaller.")

  // EXIF orientations 5-8 rotate by 90 degrees, swapping width and height.
  const swapped = (metadata.orientation ?? 1) >= 5
  return {
    width: swapped ? rawHeight : rawWidth,
    height: swapped ? rawWidth : rawHeight,
    sourceFormat: sniffed,
    hasAlpha: Boolean(metadata.hasAlpha),
  }
}

async function webpWithinBudget(pipeline: () => sharp.Sharp, targetBytes: number) {
  let last: Buffer | null = null
  for (const quality of WEBP_QUALITIES) {
    last = await pipeline().webp({ quality, effort: 5, smartSubsample: true }).toBuffer()
    if (last.length <= targetBytes) break
  }
  return last as Buffer
}

export type ProcessedMainImage = {
  large: { buffer: Buffer; width: number; height: number; bytes: number }
  small: { buffer: Buffer; width: number; height: number; bytes: number }
  originalBytes: number
}

/** Crops (16:9, inside the image), resizes to 1600 × 900 and 800 × 450, and compresses to WebP. */
export async function processMerchantMainImage(
  input: Buffer,
  crop: CropRect,
): Promise<ProcessedMainImage> {
  const image = await readUploadedImage(input, MAX_MAIN_IMAGE_BYTES, "10 MB")
  if (image.width < MAIN_IMAGE_MIN.width || image.height < MAIN_IMAGE_MIN.height) {
    throw new LogoValidationError(
      `This image is ${image.width} × ${image.height} px. Main images must be at least ${MAIN_IMAGE_MIN.width} × ${MAIN_IMAGE_MIN.height} px.`,
    )
  }
  const check = validateCrop(MAIN_IMAGE_SPEC, crop, image.width, image.height)
  if (!check.ok) throw new LogoValidationError(check.message)

  const cropped = (width: number, height: number) => () =>
    sharp(input, { limitInputPixels: MAX_LOGO_PIXELS })
      .autoOrient()
      .extract(crop)
      .resize({ width, height, fit: "fill" })
      .flatten({ background: "#ffffff" })

  try {
    const [large, small] = await Promise.all([
      webpWithinBudget(cropped(MAIN_IMAGE_SPEC.outputWidth, MAIN_IMAGE_SPEC.outputHeight), MAIN_IMAGE_TARGET_BYTES),
      webpWithinBudget(cropped(MAIN_IMAGE_SMALL.width, MAIN_IMAGE_SMALL.height), MAIN_IMAGE_SMALL_TARGET_BYTES),
    ])
    return {
      large: { buffer: large, width: MAIN_IMAGE_SPEC.outputWidth, height: MAIN_IMAGE_SPEC.outputHeight, bytes: large.length },
      small: { buffer: small, width: MAIN_IMAGE_SMALL.width, height: MAIN_IMAGE_SMALL.height, bytes: small.length },
      originalBytes: input.length,
    }
  } catch {
    throw new LogoValidationError("The image could not be processed.")
  }
}

/**
 * Crops a logo to a 512 × 512 square. Any part of the square outside the image (when the administrator zooms
 * out to add padding) is transparent. Encoded losslessly as PNG or WebP, whichever is smaller.
 */
export async function processCroppedLogo(input: Buffer, crop: CropRect): Promise<ProcessedLogo & { originalBytes: number }> {
  const image = await readUploadedImage(input, MAX_LOGO_BYTES, "4 MB")
  const check = validateCrop(LOGO_SPEC, crop, image.width, image.height)
  if (!check.ok) throw new LogoValidationError(check.message)

  const size = LOGO_SPEC.outputWidth
  const scale = size / crop.width
  const x0 = Math.max(0, crop.left)
  const y0 = Math.max(0, crop.top)
  const x1 = Math.min(image.width, crop.left + crop.width)
  const y1 = Math.min(image.height, crop.top + crop.height)
  const offsetX = Math.min(size - 1, Math.max(0, Math.round((x0 - crop.left) * scale)))
  const offsetY = Math.min(size - 1, Math.max(0, Math.round((y0 - crop.top) * scale)))
  const pieceWidth = Math.max(1, Math.min(size - offsetX, Math.round((x1 - x0) * scale)))
  const pieceHeight = Math.max(1, Math.min(size - offsetY, Math.round((y1 - y0) * scale)))

  let composed: Buffer
  try {
    const piece = await sharp(input, { limitInputPixels: MAX_LOGO_PIXELS })
      .autoOrient()
      .extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })
      .resize({ width: pieceWidth, height: pieceHeight, fit: "fill" })
      .ensureAlpha()
      .png()
      .toBuffer()
    composed = await sharp({
      create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([{ input: piece, left: offsetX, top: offsetY }])
      .png()
      .toBuffer()
  } catch {
    throw new LogoValidationError("The image could not be processed.")
  }

  const [png, webp] = await Promise.all([
    sharp(composed).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer(),
    sharp(composed).webp({ lossless: true, effort: 6, alphaQuality: 100 }).toBuffer(),
  ])
  const useWebp = webp.length < png.length
  const buffer = useWebp ? webp : png
  return {
    buffer,
    format: useWebp ? "webp" : "png",
    contentType: useWebp ? "image/webp" : "image/png",
    extension: useWebp ? "webp" : "png",
    width: size,
    height: size,
    bytes: buffer.length,
    sourceFormat: image.sourceFormat,
    hasAlpha: true,
    originalBytes: input.length,
  }
}
