"use client"

import type { MouseEvent } from "react"
import { Heart } from "lucide-react"
import { useAuth } from "@/context/auth-context"
import { redirectSignedOutToJoin, type JoinPlan } from "@/lib/join-href"

/** Heart on cards shown before membership. Signed-out taps open `/join`; it never shows as favourited. */
export function SignedOutFavouriteButton({ plan }: { plan: JoinPlan }) {
  const { isAuthenticated, authLoading } = useAuth()

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault()
    e.stopPropagation()
    if (authLoading || isAuthenticated) return
    redirectSignedOutToJoin(plan)
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      className="-m-2 p-2 text-gray-300 hover:text-[#eb221c] transition-colors flex-shrink-0"
      aria-label="Add to favourites"
    >
      <Heart className="h-4 w-4" aria-hidden="true" />
    </button>
  )
}
