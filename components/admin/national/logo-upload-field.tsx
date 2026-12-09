"use client"

import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from "react"
import { AlertCircle, ImageUp, Loader2, Store } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BrandImageCropper, CHECKERBOARD_STYLE, CroppedPreview } from "@/components/admin/national/brand-image-cropper"
import { MerchantLogoMark } from "@/components/national/merchant-logo-mark"
import { LOGO_SPEC, cropRectFor, initialCropView, type CropView } from "@/lib/national/crop-math"

const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"] as const
const MAX_BYTES = 4 * 1024 * 1024

export type LogoUploadResult<TBrand> = {
  brand: TBrand
  message: string
  isWarning: boolean
}

type Selection = {
  file: File
  previewUrl: string
  width: number
  height: number
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function readImageSize(url: string) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => reject(new Error("unreadable"))
    image.src = url
  })
}

export function LogoUploadField<TBrand>({
  brandId,
  brandName,
  currentLogoUrl,
  onUploaded,
}: {
  brandId: string
  brandName: string
  currentLogoUrl: string | null
  onUploaded: (result: LogoUploadResult<TBrand>) => void
}) {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [view, setView] = useState<CropView>(() => initialCropView(1, 1))
  const [isUploading, setIsUploading] = useState(false)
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
      setError("Choose a PNG, JPEG or WebP image. SVG and other formats are not accepted.")
      resetInput()
      return
    }
    if (file.size > MAX_BYTES) {
      setError(`This file is ${formatBytes(file.size)}. Logos must be 4 MB or smaller.`)
      resetInput()
      return
    }

    const previewUrl = URL.createObjectURL(file)
    try {
      const { width, height } = await readImageSize(previewUrl)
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
    if (!selection || isUploading) return
    setIsUploading(true)
    setError("")
    try {
      const body = new FormData()
      body.append("file", selection.file)
      body.append("crop", JSON.stringify(cropRectFor(LOGO_SPEC, view, selection.width, selection.height)))
      const response = await fetch(`/api/admin/national/brands/${encodeURIComponent(brandId)}/logo`, {
        method: "POST",
        cache: "no-store",
        body,
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.success) {
        setError(data?.message || "Failed to upload the logo.")
        return
      }
      const logo = data.logo
      const details = logo
        ? ` Saved as ${String(logo.format).toUpperCase()}, ${logo.width} × ${logo.height}px, ${formatBytes(logo.bytes)} (original ${formatBytes(logo.originalBytes)}).`
        : ""
      onUploaded({
        brand: data.brand as TBrand,
        message: `${data.message || "Logo saved."}${data.partial ? "" : details}`,
        isWarning: Boolean(data.partial),
      })
      setSelection(null)
      resetInput()
    } catch {
      setError("Network error. The logo was not uploaded. Please try again.")
    } finally {
      setIsUploading(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {selection ? (
        <>
          <BrandImageCropper
            id={`${inputId}-logo`}
            label={`Logo crop for ${brandName}`}
            spec={LOGO_SPEC}
            guide="logo"
            src={selection.previewUrl}
            sourceWidth={selection.width}
            sourceHeight={selection.height}
            view={view}
            onViewChange={onViewChange}
            disabled={isUploading}
          />
          <p id={`${inputId}-logo-help`} className="text-xs leading-relaxed text-gray-600">
            The logo can fill the frame; keep it inside the thin dashed line so the rounded corners never touch it. Zooming
            out adds transparent padding. Saved as a 512 × 512 square.
          </p>
          <div className="flex items-end justify-center gap-4" aria-label="How the logo will appear to customers">
            {[
              { box: "h-16 w-16 rounded-2xl", shadow: true, label: "Merchant page" },
              { box: "h-[72px] w-[72px] rounded-xl", shadow: true, label: "Merchant card" },
              { box: "h-10 w-10 rounded-lg", shadow: false, label: "Offer card" },
            ].map((preview) => (
              <div key={preview.label} className="flex flex-col items-center gap-1">
                <MerchantLogoMark name={brandName} className={preview.box} shadow={preview.shadow}>
                  <CroppedPreview
                    spec={LOGO_SPEC}
                    src={selection.previewUrl}
                    sourceWidth={selection.width}
                    sourceHeight={selection.height}
                    view={view}
                  />
                </MerchantLogoMark>
                <span className="text-[11px] text-gray-500">{preview.label}</span>
              </div>
            ))}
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
          <div
            className="mx-auto flex aspect-square w-40 items-center justify-center overflow-hidden rounded-lg border"
            style={currentLogoUrl ? CHECKERBOARD_STYLE : undefined}
          >
            {currentLogoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={currentLogoUrl} alt={`${brandName} logo`} className="h-full w-full object-contain" />
            ) : (
              <div className="flex flex-col items-center gap-2 text-gray-500">
                <Store className="h-8 w-8" aria-hidden="true" />
                <span className="text-sm">No logo uploaded</span>
              </div>
            )}
          </div>
          <p className="text-xs text-gray-500">
            PNG, JPEG or WebP, up to 4 MB. You can crop and pad it before saving. Transparent PNG or WebP works best.
          </p>
        </>
      )}

      {error && (
        <div className="flex gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={ACCEPTED_TYPES.join(",")}
        className="sr-only"
        onChange={handleFileChange}
        disabled={isUploading}
      />

      {selection ? (
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" className="flex-1 bg-transparent" onClick={handleCancel} disabled={isUploading}>
            Cancel
          </Button>
          <Button
            type="button"
            className="flex-1 bg-red-600 text-white hover:bg-red-700"
            onClick={handleUpload}
            disabled={isUploading}
          >
            {isUploading ? (
              <>
                <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />
                Saving…
              </>
            ) : (
              "Save logo"
            )}
          </Button>
        </div>
      ) : (
        <Button type="button" variant="outline" className="w-full bg-transparent" asChild>
          <label htmlFor={inputId} className="cursor-pointer">
            <ImageUp className="mr-2 h-4 w-4" aria-hidden="true" />
            {currentLogoUrl ? "Choose a new logo" : "Choose logo"}
          </label>
        </Button>
      )}
    </div>
  )
}
