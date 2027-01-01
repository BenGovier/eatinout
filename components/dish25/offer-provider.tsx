"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { X } from "lucide-react"
import { CopyCode } from "@/components/dish25/copy-code"
import { DISH25_ROUTES } from "@/components/dish25/campaign"

type OfferContext = { openCode: (location: string) => void; dialogOpen: boolean }

const Context = createContext<OfferContext>({ openCode: () => {}, dialogOpen: false })

export function useDish25Offer() {
  return useContext(Context)
}

export function Dish25OfferProvider({ children }: { children: React.ReactNode }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [location, setLocation] = useState("hero")

  const openCode = useCallback((from: string) => {
    const dialog = dialogRef.current
    if (!dialog || typeof dialog.showModal !== "function") {
      window.location.href = DISH25_ROUTES.premium
      return
    }
    setLocation(from)
    dialog.showModal()
    setDialogOpen(true)
  }, [])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const onClose = () => setDialogOpen(false)
    dialog.addEventListener("close", onClose)
    return () => dialog.removeEventListener("close", onClose)
  }, [])

  const value = useMemo(() => ({ openCode, dialogOpen }), [openCode, dialogOpen])

  return (
    <Context.Provider value={value}>
      {children}
      <dialog
        ref={dialogRef}
        className="d25-dialog"
        aria-labelledby="d25-dialog-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close()
        }}
      >
        <div className="d25-dialog-card">
          <button
            type="button"
            className="d25-dialog-close"
            aria-label="Close"
            onClick={() => dialogRef.current?.close()}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
          <p className="d25-eyebrow d25-eyebrow--red">Dishcover in Food</p>
          <h2 id="d25-dialog-title" className="d25-dialog-title">
            25% off your <em>membership</em>
          </h2>
          <p className="d25-dialog-body">
            Copy your code and enter it at EatinOut checkout when you choose Premium.
          </p>
          <CopyCode variant="panel" location="dialog" />
          <a
            href={DISH25_ROUTES.premium}
            className="d25-btn d25-btn--primary d25-btn--block"
            data-home-event="dish25_continue_click"
            data-home-location={location}
          >
            Continue to EatinOut
          </a>
          <p className="d25-dialog-note">Check your discount and renewal price before confirming.</p>
        </div>
      </dialog>
    </Context.Provider>
  )
}

/** A real link to the Premium journey; with JavaScript it first shows the DISH25 code panel. */
export function PremiumButton({
  location,
  label = "Get 25% off Premium",
  className = "d25-btn d25-btn--primary",
}: {
  location: string
  label?: string
  className?: string
}) {
  const { openCode } = useDish25Offer()
  return (
    <a
      href={DISH25_ROUTES.premium}
      className={className}
      data-home-event="dish25_premium_click"
      data-home-location={location}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
        event.preventDefault()
        openCode(location)
      }}
    >
      {label}
    </a>
  )
}
