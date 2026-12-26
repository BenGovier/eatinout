"use client"

import type React from "react"
import { SessionProvider } from "next-auth/react"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { useAuth } from "@/context/auth-context"
import { Spinner } from "@/components/ui/spinner"
import { getSafeReturnUrl } from "@/lib/safe-return-url"

const ARRIVAL_WAIT_MS = 3000

function getSignedInDestination(role: string): string | null {
    if (role === "user") {
        const redirect = new URLSearchParams(window.location.search).get("redirect")
        return getSafeReturnUrl(redirect, "/restaurants")
    }
    if (role === "restaurant") return "/dashboard"
    if (role === "admin") return "/admin/dashboard"
    return null
}

export default function DashboardLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const router = useRouter()
    const { user, authLoading, isAuthenticated } = useAuth()
    // Decided once from AuthProvider when the visitor arrives. A sign-in completed on
    // this page navigates itself, so the layout must not issue a competing redirect.
    const [arrival, setArrival] = useState<"pending" | "redirecting" | "form">("pending")

    useEffect(() => {
        if (arrival !== "pending" || authLoading) return
        const destination = isAuthenticated && user ? getSignedInDestination(user.role) : null
        if (destination) {
            setArrival("redirecting")
            router.replace(destination)
        } else {
            setArrival("form")
        }
    }, [arrival, authLoading, isAuthenticated, user, router])

    // A slow check must not hide the form; signing in here replaces any pending verdict.
    useEffect(() => {
        if (arrival !== "pending") return
        const timer = setTimeout(() => {
            setArrival((current) => (current === "pending" ? "form" : current))
        }, ARRIVAL_WAIT_MS)
        return () => clearTimeout(timer)
    }, [arrival])

    if (arrival !== "form") {
        return (
            <Spinner />
        )
    }

    return (
        <SessionProvider>{children}</SessionProvider>
    )
}
