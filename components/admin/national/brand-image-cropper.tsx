"use client"

import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react"
import { Minus, Move, Plus } from "lucide-react"
import { Slider } from "@/components/ui/slider"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  LOGO_SAFE_INSET,
  baseCropWidth,
  clampCropView,
  cropImageStyle,
  exactCrop,
  maxZoomFor,
  type CropSpec,
  type CropView,
} from "@/lib/national/crop-math"

export const CHECKERBOARD_STYLE = {
  backgroundColor: "#ffffff",
  backgroundImage:
    "linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
} as const

/** Renders the crop of a local image so it fills its container (any area outside the image stays empty). */
export function CroppedPreview({
  spec,
  src,
  sourceWidth,
  sourceHeight,
  view,
  alt = "",
}: {
  spec: CropSpec
  src: string
  sourceWidth: number
  sourceHeight: number
  view: CropView
  alt?: string
}) {
  const crop = exactCrop(spec, view, sourceWidth, sourceHeight)
  return (
    // eslint-disable-next-line @next/next/no-img-element -- local blob URL preview
    <img
      src={src}
      alt={alt}
      draggable={false}
      className="pointer-events-none absolute max-w-none select-none"
      style={cropImageStyle(crop, sourceWidth, sourceHeight)}
    />
  )
}

type Props = {
  id: string
  label: string
  spec: CropSpec
  guide: "logo" | "main"
  src: string
  sourceWidth: number
  sourceHeight: number
  view: CropView
  onViewChange: (update: (view: CropView) => CropView) => void
  disabled?: boolean
}

export function BrandImageCropper({
  id,
  label,
  spec,
  guide,
  src,
  sourceWidth,
  sourceHeight,
  view,
  onViewChange,
  disabled,
}: Props) {
  const frameRef = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinchDistance = useRef<number | null>(null)
  const maxZoom = maxZoomFor(spec, sourceWidth, sourceHeight)

  const update = (change: (view: CropView) => CropView) =>
    onViewChange((current) => clampCropView(spec, change(current), sourceWidth, sourceHeight))

  const sourcePixelsPerScreenPixel = (zoom: number) => {
    const frameWidth = frameRef.current?.getBoundingClientRect().width || 1
    return baseCropWidth(spec, sourceWidth, sourceHeight) / zoom / frameWidth
  }

  // React registers wheel listeners as passive, so preventDefault needs a native listener.
  useEffect(() => {
    const frame = frameRef.current
    if (!frame || disabled) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const factor = Math.exp(-event.deltaY * 0.0015)
      onViewChange((current) => clampCropView(spec, { ...current, zoom: current.zoom * factor }, sourceWidth, sourceHeight))
    }
    frame.addEventListener("wheel", onWheel, { passive: false })
    return () => frame.removeEventListener("wheel", onWheel)
  }, [disabled, onViewChange, spec, sourceWidth, sourceHeight])

  const distance = () => {
    const [a, b] = [...pointers.current.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    pinchDistance.current = distance()
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const previous = pointers.current.get(event.pointerId)
    if (!previous || disabled) return
    const next = { x: event.clientX, y: event.clientY }
    pointers.current.set(event.pointerId, next)

    if (pointers.current.size >= 2) {
      const current = distance()
      if (current && pinchDistance.current) {
        const factor = current / pinchDistance.current
        update((v) => ({ ...v, zoom: v.zoom * factor }))
      }
      pinchDistance.current = current
      return
    }

    const dx = next.x - previous.x
    const dy = next.y - previous.y
    update((v) => {
      const scale = sourcePixelsPerScreenPixel(v.zoom)
      return { ...v, centerX: v.centerX - dx * scale, centerY: v.centerY - dy * scale }
    })
  }

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId)
    pinchDistance.current = distance()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    const step = (baseCropWidth(spec, sourceWidth, sourceHeight) / view.zoom) * (event.shiftKey ? 0.1 : 0.02)
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }
    if (moves[event.key]) {
      event.preventDefault()
      const [x, y] = moves[event.key]
      update((current) => ({ ...current, centerX: current.centerX + x, centerY: current.centerY + y }))
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault()
      update((current) => ({ ...current, zoom: current.zoom + 0.1 }))
    } else if (event.key === "-") {
      event.preventDefault()
      update((current) => ({ ...current, zoom: current.zoom - 0.1 }))
    }
  }

  const zoomStep = guide === "logo" ? 0.1 : 0.25

  return (
    <div className="flex flex-col gap-3">
      <div
        ref={frameRef}
        role="application"
        aria-label={`${label}. Drag or use arrow keys to position, plus and minus to zoom.`}
        aria-describedby={`${id}-help`}
        tabIndex={disabled ? -1 : 0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
        style={guide === "logo" ? CHECKERBOARD_STYLE : undefined}
        className={cn(
          "relative w-full touch-none select-none overflow-hidden rounded-lg outline-none ring-offset-2 focus-visible:ring-2 focus-visible:ring-red-600",
          guide === "logo" ? "mx-auto aspect-square max-w-xs border border-gray-200" : "aspect-video bg-slate-900",
          disabled ? "cursor-not-allowed opacity-70" : "cursor-grab active:cursor-grabbing",
        )}
      >
        <CroppedPreview spec={spec} src={src} sourceWidth={sourceWidth} sourceHeight={sourceHeight} view={view} />

        {guide === "logo" ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute rounded-md border-2 border-dashed border-red-600/70"
            style={{ inset: `${LOGO_SAFE_INSET * 100}%` }}
          />
        ) : (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div className="absolute inset-0 grid grid-cols-3 grid-rows-3">
              {Array.from({ length: 9 }).map((_, index) => (
                <div key={index} className="border border-white/20" />
              ))}
            </div>
            {/* Areas covered on the merchant card and page: the logo (bottom left) and the back link (top left). */}
            <div className="absolute bottom-0 left-[3%] h-[18%] w-[19%] rounded-t-lg border-2 border-b-0 border-dashed border-white/80 bg-black/30" />
            <span className="absolute bottom-[19%] left-[3%] rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">
              Logo covers this
            </span>
            <div className="absolute left-[2%] top-[3%] h-[11%] w-[22%] rounded-full border-2 border-dashed border-white/80 bg-black/30" />
          </div>
        )}

        <span className="pointer-events-none absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-[11px] font-medium text-white">
          <Move className="h-3 w-3" aria-hidden="true" />
          Drag to position
        </span>
      </div>

      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-9 w-9 shrink-0 bg-transparent"
          onClick={() => update((current) => ({ ...current, zoom: current.zoom - zoomStep }))}
          disabled={disabled || view.zoom <= spec.minZoom}
          aria-label="Zoom out"
        >
          <Minus className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Slider
          value={[view.zoom]}
          min={spec.minZoom}
          max={maxZoom}
          step={0.01}
          onValueChange={([zoom]) => update((current) => ({ ...current, zoom }))}
          disabled={disabled || maxZoom <= spec.minZoom}
          aria-label="Zoom"
          className="flex-1"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-9 w-9 shrink-0 bg-transparent"
          onClick={() => update((current) => ({ ...current, zoom: current.zoom + zoomStep }))}
          disabled={disabled || view.zoom >= maxZoom}
          aria-label="Zoom in"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
