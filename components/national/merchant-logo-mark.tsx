import Image from "next/image"
import type { CSSProperties, ReactNode } from "react"
import { LOGO_SAFE_INSET } from "@/lib/national/crop-math"
import { cn } from "@/lib/utils"

/** Keeps the logo clear of the rounded corners and border; matches the cropper's safe area. */
export const LOGO_INSET_STYLE: CSSProperties = { padding: `${LOGO_SAFE_INSET * 100}%` }

type Props = {
  name: string
  src?: string | null
  /** Box size, corner radius and positioning, e.g. "h-10 w-10 rounded-lg". */
  className: string
  sizes?: string
  shadow?: boolean
  /** Renders custom content (such as a live crop preview) inside the identical frame. */
  children?: ReactNode
}

/**
 * The single logo frame used on every customer-facing surface and in the admin
 * cropper previews, so what an admin sees is exactly what a customer sees.
 */
export function MerchantLogoMark({ name, src, className, sizes = "64px", shadow = false, children }: Props) {
  return (
    <div
      className={cn(
        "relative shrink-0 overflow-hidden border border-gray-100 bg-white",
        shadow && "shadow-sm",
        className,
      )}
    >
      <div className="absolute inset-0" style={LOGO_INSET_STYLE}>
        <div className="relative h-full w-full overflow-hidden">
          {children ??
            (src ? (
              <Image src={src} alt={`${name} logo`} fill sizes={sizes} className="object-contain" />
            ) : (
              <span
                aria-hidden="true"
                className="flex h-full w-full items-center justify-center text-base font-extrabold text-gray-700"
              >
                {name.slice(0, 1).toUpperCase()}
              </span>
            ))}
        </div>
      </div>
    </div>
  )
}
