import { createHash } from "node:crypto"
import React from "react"
import sharp from "sharp"
import type { SupabaseClient } from "@supabase/supabase-js"
import { checkTarget, hostMatchesApproved, type HostResolver } from "./target-safety"

export const IMAGE_WIDTH = 1280
export const IMAGE_HEIGHT = 720
export const TARGET_IMAGE_BYTES = 100 * 1024
const MAX_DOWNLOAD_BYTES = 4 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 10_000
const STORAGE_PREFIX = "national/automation-images"

const INK = "#171717"
const PAPER = "#FFFFFF"
const BRAND_RED = "#DC2626"
const MUTED = "#A3A3A3"

export type ArtworkInput = { brandName: string; dealLabel: string; headline: string; logoPng: Buffer | null }

export type PreparedImage = { buffer: Buffer; width: number; height: number; bytes: number; sha256: string }

export type ImageCandidate = { url: string; alt: string; score: number }

function sha256(buffer: Buffer) {
  return createHash("sha256").update(buffer).digest("hex")
}

function dealFontSize(label: string) {
  if (label.length <= 10) return 132
  if (label.length <= 18) return 100
  if (label.length <= 28) return 76
  return 60
}

function clip(text: string, max: number) {
  const clean = text.replace(/\s+/g, " ").trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`
}

/** Deterministic: the same input always produces the same PNG. Uses next/og's bundled font, not system fonts. */
export async function renderArtworkPng(input: ArtworkInput): Promise<Buffer> {
  const { ImageResponse } = await import("next/og")
  const h = React.createElement
  const brandName = clip(input.brandName, 40)
  const dealLabel = clip(input.dealLabel, 40)
  const headline = clip(input.headline, 90)
  const logoSrc = input.logoPng ? `data:image/png;base64,${input.logoPng.toString("base64")}` : null

  const textColumn = h(
    "div",
    {
      style: {
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "62%",
        height: "100%",
        padding: "64px",
        background: INK,
      },
    },
    h("div", { style: { display: "flex", fontSize: 30, letterSpacing: 4, color: "#FCA5A5" } }, brandName.toUpperCase()),
    h(
      "div",
      { style: { display: "flex", flexDirection: "column" } },
      h("div", { style: { display: "flex", fontSize: dealFontSize(dealLabel), lineHeight: 1.05, color: PAPER } }, dealLabel),
      h("div", { style: { display: "flex", marginTop: 24, fontSize: 36, lineHeight: 1.3, color: "#E5E5E5" } }, headline),
    ),
    h("div", { style: { display: "flex", fontSize: 24, color: MUTED } }, "National offer on EatinOut"),
  )

  const brandPanel = h(
    "div",
    { style: { display: "flex", alignItems: "center", justifyContent: "center", width: "38%", height: "100%", background: BRAND_RED } },
    logoSrc
      ? h(
          "div",
          {
            style: {
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 320,
              height: 320,
              borderRadius: 32,
              background: PAPER,
            },
          },
          h("img", { src: logoSrc, width: 256, height: 256, style: { objectFit: "contain" } }),
        )
      : h(
          "div",
          { style: { display: "flex", padding: "40px", fontSize: 64, lineHeight: 1.1, color: PAPER, textAlign: "center" } },
          brandName,
        ),
  )

  const element = h("div", { style: { display: "flex", width: "100%", height: "100%" } }, textColumn, brandPanel)
  const response = new ImageResponse(element, { width: IMAGE_WIDTH, height: IMAGE_HEIGHT })
  return Buffer.from(await response.arrayBuffer())
}

/** Encodes a 1280x720 WebP at the highest quality that fits the byte target, stepping size down only if needed. */
export async function optimiseToWebp(input: Buffer): Promise<PreparedImage> {
  const sizes: [number, number][] = [
    [IMAGE_WIDTH, IMAGE_HEIGHT],
    [960, 540],
  ]
  let smallest: { buffer: Buffer; width: number; height: number } | null = null
  for (const [width, height] of sizes) {
    for (const quality of [82, 74, 66, 58, 50, 42]) {
      const buffer = await sharp(input, { failOn: "error" })
        .rotate()
        .resize(width, height, { fit: "cover", position: "attention" })
        .webp({ quality, effort: 4 })
        .toBuffer()
      if (!smallest || buffer.length < smallest.buffer.length) smallest = { buffer, width, height }
      if (buffer.length <= TARGET_IMAGE_BYTES) return { buffer, width, height, bytes: buffer.length, sha256: sha256(buffer) }
    }
  }
  const best = smallest!
  return { ...best, bytes: best.buffer.length, sha256: sha256(best.buffer) }
}

/** Logo pixels for the artwork, padded onto a transparent square so any aspect ratio fits the panel. */
export async function prepareLogoPng(input: Buffer): Promise<Buffer> {
  return sharp(input, { failOn: "error" })
    .resize(256, 256, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()
}

const STOP_WORDS = new Set(["the", "and", "for", "off", "with", "your", "our", "all", "any", "get", "a", "an", "of", "on", "at", "to"])

function tokens(text: string) {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token))
}

/**
 * Ranks images on the scraped page by how clearly their alt text or filename refers to the offer. Only images on
 * the source's approved site are considered; generic assets (icons, sprites, tracking pixels) are ignored.
 */
export function findImageCandidates(markdown: string, allowedHost: string, offerTitle: string): ImageCandidate[] {
  const wanted = new Set(tokens(offerTitle))
  const seen = new Set<string>()
  const found: ImageCandidate[] = []
  for (const match of markdown.matchAll(/!\[([^\]]{0,300})\]\((https:\/\/[^\s)]{1,2000})\)/g)) {
    const [, alt, url] = match
    if (seen.has(url)) continue
    seen.add(url)
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      continue
    }
    if (!hostMatchesApproved(parsed.hostname, allowedHost)) continue
    if (/\.(svg|gif|ico)(\?|$)/i.test(parsed.pathname) || /(icon|sprite|logo|pixel|spacer|badge)/i.test(parsed.pathname)) continue
    const words = new Set([...tokens(alt), ...tokens(decodeURIComponent(parsed.pathname))])
    let score = 0
    for (const word of words) if (wanted.has(word)) score += 1
    if (score > 0) found.push({ url, alt, score })
  }
  return found.sort((a, b) => b.score - a.score).slice(0, 3)
}

export type DownloadDeps = { fetch: typeof fetch; resolve: HostResolver }

/** Downloads an image from the approved site only, without redirects, with a timeout and a size limit. */
export async function downloadApprovedImage(url: string, allowedHost: string, deps: DownloadDeps): Promise<Buffer | null> {
  const target = await checkTarget(url, allowedHost, deps.resolve)
  if (!target.ok) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)
  try {
    const res = await deps.fetch(target.url, { redirect: "error", signal: controller.signal, cache: "no-store" })
    if (!res.ok || !res.body) return null
    const type = res.headers.get("content-type") ?? ""
    if (!/^image\/(jpeg|png|webp|avif)/i.test(type)) return null
    const declared = Number(res.headers.get("content-length") ?? "0")
    if (declared > MAX_DOWNLOAD_BYTES) return null
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_DOWNLOAD_BYTES) {
        controller.abort()
        return null
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Brand logos are only read from EatinOut's own storage, where an administrator uploaded them. */
export function isOwnStorageUrl(url: string | null, supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL): boolean {
  if (!url || !supabaseUrl) return false
  try {
    const target = new URL(url)
    const own = new URL(supabaseUrl)
    return target.protocol === "https:" && target.hostname === own.hostname && target.pathname.startsWith("/storage/v1/object/public/")
  } catch {
    return false
  }
}

export async function fetchOwnStorageImage(url: string, fetcher: typeof fetch = fetch): Promise<Buffer | null> {
  if (!isOwnStorageUrl(url)) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)
  try {
    const res = await fetcher(url, { redirect: "error", signal: controller.signal, cache: "no-store" })
    if (!res.ok) return null
    const buffer = Buffer.from(await res.arrayBuffer())
    return buffer.length > 0 && buffer.length <= MAX_DOWNLOAD_BYTES ? buffer : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function storageBucket() {
  return (process.env.SUPABASE_STORAGE_BUCKET || "eatinout-staging-storage").trim()
}

export type StoredImage = { url: string; created: boolean; id?: string }

/**
 * Stores an image under a content-addressed path and registers it. Re-storing identical content is a no-op that
 * returns the existing URL, so retries and re-scans never duplicate files.
 */
export async function storeAutomationImage(
  db: SupabaseClient,
  input: {
    brandId: string
    kind: "generated_artwork" | "authorised_source"
    image: PreparedImage
    sourceUrl: string | null
    /** Lightweight mobile variant, stored beside the main image. */
    small?: PreparedImage
  },
): Promise<StoredImage> {
  const { data: existing, error: lookupError } = await db
    .from("national_automation_images")
    .select("id, public_url")
    .eq("brand_id", input.brandId)
    .eq("content_sha256", input.image.sha256)
    .maybeSingle<{ id: string; public_url: string }>()
  if (lookupError) throw new Error(`automation image lookup failed: ${lookupError.message}`)
  if (existing) return { url: existing.public_url, created: false, id: existing.id }

  const bucket = storageBucket()
  let smallPublicUrl: string | null = null
  if (input.small) {
    const smallPath = `${STORAGE_PREFIX}/${input.brandId}/${input.image.sha256}-sm.webp`
    const { error: smallError } = await db.storage.from(bucket).upload(smallPath, input.small.buffer, {
      contentType: "image/webp",
      cacheControl: "31536000",
      upsert: false,
    })
    if (smallError && !/exists|duplicate/i.test(smallError.message)) {
      throw new Error(`automation image upload failed: ${smallError.message}`)
    }
    smallPublicUrl = db.storage.from(bucket).getPublicUrl(smallPath).data.publicUrl
  }
  const path = `${STORAGE_PREFIX}/${input.brandId}/${input.image.sha256}.webp`
  const { error: uploadError } = await db.storage.from(bucket).upload(path, input.image.buffer, {
    contentType: "image/webp",
    cacheControl: "31536000",
    upsert: false,
  })
  if (uploadError && !/exists|duplicate/i.test(uploadError.message)) {
    throw new Error(`automation image upload failed: ${uploadError.message}`)
  }
  const {
    data: { publicUrl },
  } = db.storage.from(bucket).getPublicUrl(path)

  const { data, error } = await db.rpc("national_automation_register_image", {
    p_brand_id: input.brandId,
    p_kind: input.kind,
    p_content_sha256: input.image.sha256,
    p_storage_path: path,
    p_public_url: publicUrl,
    p_source_url: input.sourceUrl,
    p_width: input.image.width,
    p_height: input.image.height,
    p_bytes: input.image.bytes,
    p_small_public_url: smallPublicUrl ?? null,
  })
  if (error) throw new Error(`automation image registration failed: ${error.message}`)
  const row = (Array.isArray(data) ? data[0] : data) as { image_id?: string; public_url: string; created: boolean } | null
  if (!row?.public_url) throw new Error("automation image registration returned no row")
  return { url: row.public_url, created: row.created, id: row.image_id }
}
