"use client"

import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from "react"
import useSWR from "swr"
import { AlertCircle, ImageUp, Loader2, Lock, RotateCcw, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BrandImageCropper, CroppedPreview } from "@/components/admin/national/brand-image-cropper"
import { formatBytes, readImageSize } from "@/components/admin/national/logo-upload-field"
import {
  MAIN_IMAGE_MIN,
  MAIN_IMAGE_SPEC,
  cropRectFor,
  initialCropView,
  type CropView,
} from "@/lib/national/crop-math"
import type { MainImageState } from "@/lib/national/merchant-main-image"

const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"] as const
const MAX_BYTES = 10 * 1024 * 1024

type MainImageResponse = {
  success: boolean
  message?: string
  mainImage?: MainImageState
  automaticAvailable?: boolean
}

type Selection = { file: File; previewUrl: string; width: number; height: number }

async function fetcher(url: string): Promise<MainImageResponse> {
  const response = await fetch(url, { cache: "no-store" })
  const data = (await response.json().catch(() => null)) as MainImageResponse | null
  if (!response.ok || !data?.success) throw new Error(data?.message || "Failed to load the main image")
  return data
}

export function MainImageManager({
  brandId,
  brandName,
  logoUrl,
  onNotice,
}: {
  brandId: string
  brandName: string
  logoUrl: string | null
  onNotice: (notice: { message: string; isWarning: boolean }) => void
}) {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const endpoint = `/api/admin/national/brands/${encodeURIComponent(brandId)}/main-image`
  const { data, error: loadError, isLoading, mutate } = useSWR(endpoint, fetcher, { revalidateOnFocus: false })
  const [selection, setSelection] = useState<Selection | null>(null)
  const [view, setView] = useState<CropView>(() => initialCropView(1, 1))
  const [busy, setBusy] = useState<"upload" | "restore" | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!selection) return
    const url = selection.previewUrl
    return () => URL.revokeObjectURL(url)
  }, [selection?.previewUrl]) // eslint-disable-line react-hooks/exhaustive-deps

  const onViewChange = useCallback((update: (view: CropView) => CropView) => setView(update), [])

  function resetInput() {
    if (inputRef.current) inputRef.current.value = ""
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    setError("")
    if (!file) return
    if (!ACCEPTED_TYPES.includes(file.type as (typeof ACCEPTED_TYPES)[number])) {
      setError("Choose a PNG, JPEG or WebP image.")
      resetInput()
      return
    }
    if (file.size > MAX_BYTES) {
      setError(`This file is ${formatBytes(file.size)}. Main images must be 10 MB or smaller.`)
      resetInput()
      return
    }
    const previewUrl = URL.createObjectURL(file)
    try {
      const { width, height } = await readImageSize(previewUrl)
      if (width < MAIN_IMAGE_MIN.width || height < MAIN_IMAGE_MIN.height) {
        URL.revokeObjectURL(previewUrl)
        setError(
          `This image is ${width} × ${height}px. Main images must be at least ${MAIN_IMAGE_MIN.width} × ${MAIN_IMAGE_MIN.height}px.`,
        )
        resetInput()
        return
      }
      setSelection({ file, previewUrl, width, height })
      setView(initialCropView(width, height))
    } catch {
      URL.revokeObjectURL(previewUrl)
      setError("This image could not be read. Try a different file.")
      resetInput()
    }
  }

  function handleCancel() {
    setSelection(null)
    setError("")
    resetInput()
  }

  async function handleUpload() {
    if (!selection || busy) return
    setBusy("upload")
    setError("")
    try {
      const body = new FormData()
      body.append("file", selection.file)
      body.append("crop", JSON.stringify(cropRectFor(MAIN_IMAGE_SPEC, view, selection.width, selection.height)))
      const response = await fetch(endpoint, { method: "POST", cache: "no-store", body })
      const result = await response.json().catch(() => null)
      if (!response.ok || !result?.success) {
        setError(result?.message || "Failed to upload the main image.")
        return
      }
      await mutate(result, { revalidate: false })
      const upload = result.upload
      const details = upload
        ? ` Saved at ${upload.width} × ${upload.height}px (${formatBytes(upload.bytes)}) with an ${formatBytes(upload.smallBytes)} mobile version, from a ${formatBytes(upload.originalBytes)} original.`
        : ""
      onNotice({ message: `${result.message}${details}`, isWarning: !result.auditLogged })
      setSelection(null)
      resetInput()
    } catch {
      setError("Network error. The image was not uploaded. Please try again.")
    } finally {
      setBusy(null)
    }
  }

  async function handleRestore() {
    if (busy) return
    if (!window.confirm("Remove the uploaded image and let automation choose the main image again?")) return
    setBusy("restore")
    setError("")
    try {
      const response = await fetch(endpoint, { method: "DELETE", cache: "no-store" })
      const result = await response.json().catch(() => null)
      if (!response.ok || !result?.success) {
        setError(result?.message || "Failed to restore automatic selection.")
        return
      }
      await mutate(result, { revalidate: false })
      onNotice({ message: result.message, isWarning: !result.auditLogged })
    } catch {
      setError("Network error. Nothing was changed. Please try again.")
    } finally {
      setBusy(null)
    }
  }

  const mainImage = data?.mainImage
  const isManual = mainImage?.source === "manual"

  return (
    <div className="flex flex-col gap-4">
      {selection ? (
        <>
          <BrandImageCropper
            id={`${inputId}-main`}
            label={`Main image crop for ${brandName}`}
            spec={MAIN_IMAGE_SPEC}
            guide="main"
            src={selection.previewUrl}
            sourceWidth={selection.width}
            sourceHeight={selection.height}
            view={view}
            onViewChange={onViewChange}
            disabled={busy !== null}
          />
          <p id={`${inputId}-main-help`} className="text-xs leading-relaxed text-gray-600">
            Keep important detail away from the dashed areas: the logo sits bottom left on cards and on the merchant
            page. Saved at 1600 × 900 with an 800 × 450 mobile version.
          </p>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-gray-700">Card preview</span>
            <div className="relative aspect-video w-full max-w-xs overflow-hidden rounded-xl bg-slate-900 shadow-sm">
              <CroppedPreview
                spec={MAIN_IMAGE_SPEC}
                src={selection.previewUrl}
                sourceWidth={selection.width}
                sourceHeight={selection.height}
                view={view}
              />
              {logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={logoUrl}
                  alt=""
                  className="absolute bottom-2 left-2 h-10 w-10 rounded-lg border border-gray-200 bg-white object-contain shadow"
                />
              ) : null}
            </div>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-gray-600">
            <dt className="font-medium text-gray-700">File</dt>
            <dd className="truncate">{selection.file.name}</dd>
            <dt className="font-medium text-gray-700">Original</dt>
            <dd>
              {selection.width} × {selection.height}px, {formatBytes(selection.file.size)}
            </dd>
          </dl>
        </>
      ) : (
        <>
          <div className="relative aspect-video w-full overflow-hidden rounded-lg border bg-slate-100">
            {isLoading ? (
              <div className="flex h-full items-center justify-center text-gray-500">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                <span className="sr-only">Loading main image</span>
              </div>
            ) : mainImage?.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={mainImage.url} alt={`${brandName} main image`} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center text-sm text-gray-500">
                <span>No main image</span>
                <span className="text-xs">The merchant shows its plain card until one is chosen.</span>
              </div>
            )}
          </div>

          {mainImage ? (
            <div className="flex items-start gap-2 rounded-md bg-gray-50 p-3 text-xs leading-relaxed text-gray-700">
              {isManual ? (
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              ) : (
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              )}
              <span>
                {isManual
                  ? "Uploaded by an administrator. Automation will not replace it."
                  : mainImage.url
                    ? "Chosen automatically: the newest authorised image from a live offer. It changes or clears when offers end."
                    : data?.automaticAvailable
                      ? "Automatic selection is on. An image will be chosen on the next automation run."
                      : "Automatic selection is on, but no live offer has an authorised image yet."}
                {mainImage.width && mainImage.height && mainImage.bytes ? (
                  <span className="block text-gray-500">
                    {mainImage.width} × {mainImage.height}px, {formatBytes(mainImage.bytes)}
                  </span>
                ) : null}
              </span>
            </div>
          ) : null}

          <p className="text-xs text-gray-500">
            PNG, JPEG or WebP, at least {MAIN_IMAGE_MIN.width} × {MAIN_IMAGE_MIN.height}px and up to 10 MB.
          </p>
        </>
      )}

      {(error || loadError) && (
        <div className="flex gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <span>{error || loadError?.message}</span>
        </div>
      )}

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={ACCEPTED_TYPES.join(",")}
        className="sr-only"
        onChange={handleFileChange}
        disabled={busy !== null || Boolean(loadError)}
      />

      {selection ? (
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" className="flex-1 bg-transparent" onClick={handleCancel} disabled={busy !== null}>
            Cancel
          </Button>
          <Button
            type="button"
            className="flex-1 bg-red-600 text-white hover:bg-red-700"
            onClick={handleUpload}
            disabled={busy !== null}
          >
            {busy === "upload" ? (
              <>
                <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />
                Saving…
              </>
            ) : (
              "Save main image"
            )}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Button type="button" variant="outline" className="w-full bg-transparent" asChild disabled={Boolean(loadError)}>
            <label htmlFor={inputId} className="cursor-pointer">
              <ImageUp className="mr-2 h-4 w-4" aria-hidden="true" />
              {isManual ? "Replace uploaded image" : "Upload a main image"}
            </label>
          </Button>
          {isManual ? (
            <Button type="button" variant="ghost" className="w-full" onClick={handleRestore} disabled={busy !== null}>
              {busy === "restore" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              Use automatic selection
            </Button>
          ) : null}
        </div>
      )}
    </div>
  )
}
