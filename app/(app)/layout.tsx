"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

import { MainNav } from "@/components/main-nav";
import { Logo } from "@/components/logo";
import { WalletProvider } from "@/context/wallet-context";
import ClientWrapper from "@/components/client-wrapper";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/auth-context";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";

// Signed-in customers can always manage their account, whatever their subscription status.
const ACCOUNT_MANAGEMENT_PATHS = new Set([
  "/account",
  "/account/profile",
  "/account/payment",
  "/account/contact",
  "/privacy-policy",
  "/data-deletion",
]);

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, authLoading, authUnavailable, checkAuth } = useAuth();
  const subscriptionCheckRef = useRef(false);
  const checkTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [layoutReady, setLayoutReady] = useState(false);
  const [isVerifyingStatus, setIsVerifyingStatus] = useState(false);

  const isPublicRestaurantPage = pathname?.startsWith("/restaurant/") || pathname === "/restaurants" || pathname === "/map";
  const isAccountManagementPage = !!pathname && ACCOUNT_MANAGEMENT_PATHS.has(pathname.replace(/\/+$/, "") || "/");
  console.log("user", user)
  useEffect(() => {
    if (isPublicRestaurantPage) {
      setLayoutReady(true);
      return;
    }

    if (!authLoading) {
      if (!user && authUnavailable) {
        // Verification could not complete; neither grant access nor treat this as a sign-out.
        return;
      }
      if (!user || user.role !== "user") {
        console.error("Unauthorized: Not a user or wrong role");
        const returnTo = `${window.location.pathname}${window.location.search}`;
        router.replace(`/sign-in?redirect=${encodeURIComponent(returnTo)}`);
        return;
      }
      if (user && user.role === "user") {
        if (user.subscriptionStatus === "inactive" && !user.isTrialing && !isAccountManagementPage) {
          const verifyStatusAndRedirect = async () => {
            setIsVerifyingStatus(true);
            try {
              const res = await fetch("/api/subscriptions");
              const data = await res.json();
              if (res.ok && (data.status === "active" || data.status === "trialing" || data.hasAccess)) {
                // Status is actually valid in Stripe, update context
                // Instead of hard reloading, we'll just set layout ready, and checkAuth could be called
                setLayoutReady(true);
              } else {
                // Inactive & not trialing -> send to checkout (not sign-up)
                router.replace("/checkout");
              }
            } catch (error) {
              // API/network error: don't push a logged-in user anywhere
              console.error("Status verification failed:", error);
              setLayoutReady(true);
            } finally {
              setIsVerifyingStatus(false);
            }
          };
          verifyStatusAndRedirect();
          return;
        }
        setLayoutReady(true);
      }
    }
  }, [authLoading, authUnavailable, user, router, isPublicRestaurantPage, isAccountManagementPage]);

  useEffect(() => {
    if (checkTimeoutRef.current) {
      clearTimeout(checkTimeoutRef.current);
    }

    if (subscriptionCheckRef.current || isPublicRestaurantPage) {
      setLayoutReady(true);
      return;
    }

    if (!authLoading && user && user.role === "user") {
      setLayoutReady(true);

      if (!subscriptionCheckRef.current) {
        subscriptionCheckRef.current = true;

        const runCheck = async () => {
          try {
            const response = await fetch("/api/subscriptions", {
              method: "GET",
              headers: {
                "Content-Type": "application/json",
              },
            })

            if (response.status === 500) {
              console.error("[Subscription Check] API returned 500 - keeping user session intact, not redirecting")
              // Do not logout or redirect on API errors - user may be a valid subscriber
            }
          } catch (error) {
            console.error("Error checking subscription:", error)
          } finally {
            setTimeout(() => {
              subscriptionCheckRef.current = false;
            }, 5000);
          }
        };

        if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
          (window as any).requestIdleCallback(runCheck, { timeout: 2000 });
        } else {
          setTimeout(runCheck, 0);
        }
      }
    } else if (!authLoading) {
      setLayoutReady(true);
    }

    return () => {
      if (checkTimeoutRef.current) {
        clearTimeout(checkTimeoutRef.current);
      }
    };
  }, [authLoading, user, pathname, isPublicRestaurantPage]);

  if (isPublicRestaurantPage) {
    return (
      <WalletProvider>
        <div className="flex flex-col min-h-screen">
          <header className="sticky top-0 z-50 w-full border-b bg-background">
            <div className="container flex h-16 items-center justify-between px-4">
              <div className="flex items-center justify-between w-full md:w-auto md:justify-start space-x-4">
                <Logo href="/restaurants" />
                <div className="ml-6">
                  <MainNav isAuthenticated={!!user} />
                </div>
              </div>
              <div>
                <ClientWrapper isAuthenticated={!!user} />
              </div>
            </div>
          </header>
          <main className="flex-1">{children}</main>
        </div>
      </WalletProvider>
    );
  }

  if (authLoading) {
    return (
      <Spinner />
    );
  }

  if (!user && authUnavailable) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="text-lg font-semibold text-foreground text-balance">{"We couldn't confirm you're signed in"}</h1>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground text-pretty">
          Check your connection and try again. You won&apos;t lose your place.
        </p>
        <Button type="button" onClick={() => checkAuth()}>
          Retry
        </Button>
      </main>
    );
  }

  if (!user || user.role !== "user") {
    return (
      <Spinner />
    );
  }

  if (!layoutReady || isVerifyingStatus) {
    return (
      <Spinner />
    );
  }

  return (
    <WalletProvider>
      <div className="flex flex-col min-h-screen" suppressHydrationWarning>
        <header className="sticky top-0 z-50 w-full border-b bg-background">
          <div className="container flex h-16 items-center justify-between px-4">
            <div className="flex items-center justify-between w-full md:w-auto md:justify-start space-x-4">
              <Logo href="/restaurants" />
              <div className="ml-6">
                <MainNav isAuthenticated={true} />
              </div>
            </div>
            <div>
              <ClientWrapper isAuthenticated={true} />
            </div>
          </div>
        </header>
        <main className="flex-1">{children}</main>
      </div>
    </WalletProvider>
  );
}
