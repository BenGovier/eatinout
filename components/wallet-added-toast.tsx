"use client"

import Link from "next/link"
import { toast } from "react-toastify"

/** Confirms a server-accepted wallet save without leaving the current page. */
export function showAddedToWalletToast() {
  toast.success(
    <div className="flex items-center justify-between gap-3">
      <span className="font-semibold text-dark-ink">Added to your wallet</span>
      <Link
        href="/wallet"
        className="flex-shrink-0 rounded-md px-2 py-1 text-sm font-bold text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        View wallet
      </Link>
    </div>,
    { autoClose: 5000, closeOnClick: false, role: "status" }
  )
}
