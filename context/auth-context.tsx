"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { getSession } from "next-auth/react";

export interface User {
  userId: string;
  email: string;
  role: "user" | "restaurant" | "admin";
  firstName: string;
  lastName: string;
  restaurantId: string | null;
  subscriptionStatus: "active" | "cancelled" | "inactive" | "cancelled_with_access";
  isTrialing?: boolean;
}

interface AuthContextType {
  isAuthenticated: boolean;
  user: User | null;
  authLoading: boolean;
  authError: string | null;
  /** True when the latest check could not reach a verdict (network/server failure), not when signed out. */
  authUnavailable: boolean;
  checkAuth: () => Promise<void>;
  setAuthState: (user: User | null, isAuthenticated: boolean) => void;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextType>({
  isAuthenticated: false,
  user: null,
  authLoading: true,
  authError: null,
  authUnavailable: false,
  checkAuth: async () => { },
  setAuthState: () => { },
  clearAuthError: () => { },
});

const ATTEMPT_TIMEOUT_MS = 8000;
const RETRY_DELAYS_MS = [1000, 2000];
const UNAVAILABLE_MESSAGE = "We couldn't confirm your sign-in. Check your connection and try again.";

class TemporaryAuthFailure extends Error { }
class SupersededCheck extends Error { }

type CheckOutcome =
  | { kind: "authenticated"; user: User; isAuthenticated: boolean }
  | { kind: "unauthenticated"; error: string };

function raceWithDeadline<T>(work: Promise<T>, signal: AbortSignal, ms: number, onTimeout?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(new SupersededCheck());
      return;
    }
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(new SupersededCheck());
    };
    const timer = setTimeout(() => {
      cleanup();
      onTimeout?.();
      reject(new TemporaryAuthFailure("Verification timed out"));
    }, ms);
    signal.addEventListener("abort", onAbort);
    work.then(
      (value) => { cleanup(); resolve(value); },
      (err) => { cleanup(); reject(err); }
    );
  });
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort);
  });
}

async function runVerificationAttempt(signal: AbortSignal): Promise<CheckOutcome> {
  let session: any = null;
  let sessionUnknown = false;
  try {
    session = await raceWithDeadline(getSession(), signal, ATTEMPT_TIMEOUT_MS);
  } catch (err) {
    if (err instanceof SupersededCheck) throw err;
    session = null;
    sessionUnknown = true;
  }

  if (session && session.user) {
    const sessionUser: User = {
      userId: (session.user as any).userId || "",
      email: session.user.email || "",
      role: (session.user as any).role || "user",
      firstName: (session.user as any).firstName || session.user.name?.split(" ")[0] || "",
      lastName: (session.user as any).lastName || session.user.name?.split(" ")[1] || "",
      restaurantId: (session.user as any).restaurantId || null,
      subscriptionStatus: (session.user as any).subscriptionStatus || "inactive",
      isTrialing: (session.user as any).isTrialing || false,
    };
    return { kind: "authenticated", user: sessionUser, isAuthenticated: true };
  }

  const fetchController = new AbortController();
  const abortFetch = () => fetchController.abort();
  signal.addEventListener("abort", abortFetch);
  try {
    const res = await raceWithDeadline(
      fetch("/api/auth/verify-token", { method: "POST", credentials: "include", signal: fetchController.signal }),
      signal,
      ATTEMPT_TIMEOUT_MS,
      abortFetch
    );
    const text = await raceWithDeadline(res.text(), signal, ATTEMPT_TIMEOUT_MS, abortFetch);

    let data: { success?: boolean; retryable?: boolean; user?: User; error?: string } | null = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (res.status === 401 || res.status === 403) {
      // Without a cookie verdict and with the OAuth session lookup unanswered, absence is not proven.
      if (sessionUnknown) throw new TemporaryAuthFailure("Session lookup did not complete");
      return { kind: "unauthenticated", error: data?.error || "" };
    }

    if (res.ok && data && data.user) {
      const userData: User = {
        userId: data.user.userId,
        email: data.user.email,
        role: data.user.role,
        firstName: data.user.firstName,
        lastName: data.user.lastName,
        restaurantId: data.user.restaurantId,
        subscriptionStatus: data.user.subscriptionStatus,
        isTrialing: data.user.isTrialing || false,
      };
      const isValidUser = !!data.user.userId && !!data.user.email;
      const isRestaurantAuthenticated = data.user.role === "restaurant";
      const isAdminAuthenticated = data.user.role === "admin";
      return {
        kind: "authenticated",
        user: userData,
        isAuthenticated: isValidUser || isRestaurantAuthenticated || isAdminAuthenticated,
      };
    }

    if (res.ok && data && data.success === false && !data.retryable) {
      return { kind: "unauthenticated", error: data.error || "" };
    }

    throw new TemporaryAuthFailure(`Verification unavailable (HTTP ${res.status})`);
  } finally {
    signal.removeEventListener("abort", abortFetch);
  }
}

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authUnavailable, setAuthUnavailable] = useState(false);

  // Each check owns a generation; anything that makes state authoritative bumps it,
  // so late responses, errors, timers and retries from older checks are discarded.
  const generationRef = useRef(0);
  const activeControllerRef = useRef<AbortController | null>(null);
  const activeRunRef = useRef<Promise<void> | null>(null);

  const invalidateOutstandingChecks = useCallback(() => {
    generationRef.current += 1;
    activeControllerRef.current?.abort();
    activeControllerRef.current = null;
    activeRunRef.current = null;
  }, []);

  const checkAuth = useCallback((): Promise<void> => {
    invalidateOutstandingChecks();
    const generation = generationRef.current;
    const controller = new AbortController();
    activeControllerRef.current = controller;
    const isCurrent = () => generation === generationRef.current;

    setAuthLoading(true);
    setAuthError(null);

    const run = (async () => {
      for (let attempt = 0; ; attempt++) {
        let outcome: CheckOutcome | null = null;
        try {
          outcome = await runVerificationAttempt(controller.signal);
        } catch (err) {
          if (!isCurrent()) return;
          if (!(err instanceof TemporaryAuthFailure)) {
            console.error("Auth check failed", err);
          }
        }
        if (!isCurrent()) return;

        if (outcome && outcome.kind === "authenticated") {
          setUser(outcome.user);
          setIsAuthenticated(outcome.isAuthenticated);
          setAuthError(null);
          setAuthUnavailable(false);
          setAuthLoading(false);
          activeControllerRef.current = null;
          return;
        }

        if (outcome && outcome.kind === "unauthenticated") {
          setUser(null);
          setIsAuthenticated(false);
          setAuthUnavailable(false);
          const shouldHideError = /missing|no token|user not found/i.test(outcome.error);
          if (!shouldHideError) {
            setAuthError(outcome.error || "Your session has expired. Please sign in again.");
          }
          setAuthLoading(false);
          activeControllerRef.current = null;
          return;
        }

        if (attempt >= RETRY_DELAYS_MS.length) {
          // Keep whatever verified state we already had; only the absence of a verdict is reported.
          setAuthUnavailable(true);
          setAuthError(UNAVAILABLE_MESSAGE);
          setAuthLoading(false);
          activeControllerRef.current = null;
          return;
        }

        await sleep(RETRY_DELAYS_MS[attempt], controller.signal);
        if (!isCurrent()) return;
      }
    })();

    activeRunRef.current = run;

    return run.then(async () => {
      // A superseded caller waits for the check that replaced it, so it observes final state.
      const latest = activeRunRef.current;
      if (!isCurrent() && latest && latest !== run) await latest;
    });
  }, [invalidateOutstandingChecks]);

  const setAuthState = useCallback((nextUser: User | null, authenticated: boolean) => {
    invalidateOutstandingChecks();
    setUser(nextUser);
    setIsAuthenticated(authenticated);
    setAuthError(null);
    setAuthUnavailable(false);
    setAuthLoading(false);
  }, [invalidateOutstandingChecks]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  useEffect(() => {
    checkAuth();
    return () => invalidateOutstandingChecks();
  }, [checkAuth, invalidateOutstandingChecks]);

  return (
    <AuthContext.Provider value={{ isAuthenticated, user, authLoading, authError, authUnavailable, checkAuth, setAuthState, clearAuthError }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
