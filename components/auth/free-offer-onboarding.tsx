"use client"

import type React from "react"
import { useCallback, useEffect, useRef, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, Lock, Tag } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import { EmailOtpStep } from "@/components/auth/email-otp-step"
import { MerchantLogo } from "@/components/national/big-brand-merchant-card"
import { passwordByteLength, requestEmailCode } from "@/lib/email-verification-client"
import { validateSurname } from "@/lib/person-name"
import { trackBigBrandsEvent } from "@/lib/national/track-client"
import { getSafeReturnUrl } from "@/lib/safe-return-url"

export type OnboardingOffer = {
  merchantName: string
  merchantSlug: string
  merchantLogoUrl: string | null
  offerId: string
  offerTitle: string
  dealLabel: string
}

type Props = {
  offer: OnboardingOffer
  returnUrl: string
}

const STEPS = ["name", "email", "password", "confirm", "postcode", "terms", "verify"] as const
type Step = (typeof STEPS)[number]

const MAX_PASSWORD_BYTES = 72
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const UK_POSTCODE_PATTERN = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/
const EXIT_MS = 180
const COMPLETE_REDIRECT_MS = 1400

const inputClassName =
  "h-14 w-full rounded-lg border border-[#DADDE2] bg-white px-4 text-lg text-[#20242B] outline-none transition-[border-color,box-shadow] placeholder:text-[#9AA0A8] focus:border-[#20242B] focus:ring-4 focus:ring-[#20242B]/10 aria-[invalid=true]:border-[#EB221C] aria-[invalid=true]:ring-[#EB221C]/10"

const primaryButtonClassName =
  "flex h-14 w-full items-center justify-center gap-2 rounded-lg bg-[#20242B] text-base font-semibold text-white transition-[background-color,transform] hover:bg-[#2E333C] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#20242B] focus-visible:ring-offset-2 disabled:opacity-60"

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

export function FreeOfferOnboarding({ offer, returnUrl }: Props) {
  const [step, setStep] = useState<Step>("name")
  const [direction, setDirection] = useState<"forward" | "back">("forward")
  const [exiting, setExiting] = useState(false)
  const [completed, setCompleted] = useState(false)

  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [zipCode, setZipCode] = useState("")
  const [agreeToTerms, setAgreeToTerms] = useState(false)
  const [marketingEmailConsent, setMarketingEmailConsent] = useState(false)

  const [error, setError] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)
  const [cooldown, setCooldown] = useState(60)
  const creatingRef = useRef(false)
  const fieldRef = useRef<HTMLInputElement | null>(null)
  const headingRef = useRef<HTMLHeadingElement | null>(null)

  const stepIndex = STEPS.indexOf(step)
  const progress = completed ? 100 : Math.round(((stepIndex + 1) / STEPS.length) * 100)
  const signInHref = `/sign-in?redirect=${encodeURIComponent(returnUrl)}`

  const goTo = useCallback((next: Step, dir: "forward" | "back") => {
    setError(null)
    setDirection(dir)
    if (prefersReducedMotion()) {
      setStep(next)
      return
    }
    setExiting(true)
    window.setTimeout(() => {
      setExiting(false)
      setStep(next)
    }, EXIT_MS)
  }, [])

  useEffect(() => {
    if (exiting || step === "verify") return
    const target = fieldRef.current ?? headingRef.current
    // preventScroll stops iOS jumping; scrollIntoView keeps the field and button above the keyboard.
    target?.focus({ preventScroll: true })
    const timer = window.setTimeout(() => {
      target?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [step, exiting])

  const next = () => goTo(STEPS[stepIndex + 1], "forward")
  const back = () => {
    if (stepIndex > 0) goTo(STEPS[stepIndex - 1], "back")
  }

  const submitStep = async (event: React.FormEvent) => {
    event.preventDefault()
    if (exiting || isSending) return
    setError(null)

    if (step === "name") {
      if (!firstName.trim()) return setError("Please enter your first name.")
      const surname = validateSurname(lastName)
      if (!surname.ok) {
        document.getElementById("onboard-last-name")?.focus()
        return setError(surname.message)
      }
      return next()
    }
    if (step === "email") {
      const trimmed = email.trim().toLowerCase()
      if (!EMAIL_PATTERN.test(trimmed)) return setError("Please enter a valid email address.")
      setEmail(trimmed)
      return next()
    }
    if (step === "password") {
      if (password.length < 8) return setError("Use at least 8 characters.")
      if (passwordByteLength(password) > MAX_PASSWORD_BYTES) return setError("That password is too long.")
      return next()
    }
    if (step === "confirm") {
      if (!confirmPassword) return setError("Please type your password again.")
      if (confirmPassword !== password) {
        return setError("Those passwords don't match. Check for typos, or go back to change your password.")
      }
      return next()
    }
    if (step === "postcode") {
      const normalized = zipCode.trim().toUpperCase().replace(/\s+/g, " ")
      if (!UK_POSTCODE_PATTERN.test(normalized)) return setError("Please enter a valid UK postcode.")
      setZipCode(normalized)
      return next()
    }
    if (step === "terms") {
      if (!agreeToTerms) return setError("Please agree to the Terms and Privacy Policy to continue.")
      setIsSending(true)
      const result = await requestEmailCode(email)
      setIsSending(false)
      if (!result.ok) return setError(result.message)
      setCooldown(result.cooldownSeconds)
      return next()
    }
  }

  const createAccount = async (verificationPass: string) => {
    if (creatingRef.current) return
    creatingRef.current = true
    try {
      const res = await fetch("/api/auth/register-free", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email,
          password,
          confirmPassword,
          mobile: null,
          zipCode: zipCode.trim().toUpperCase(),
          acceptedTerms: agreeToTerms,
          marketingEmailConsent,
          verificationPass,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || "We couldn't create your account. Please try again.")
      }

      sessionStorage.removeItem("selectedPriceId")
      const dataLayer = (window as Window & { dataLayer?: Record<string, unknown>[] }).dataLayer
      dataLayer?.push({ event: "free_signup_complete" })
      trackBigBrandsEvent("registration_completed", offer.merchantSlug, offer.offerId)

      setCompleted(true)
      const destination = getSafeReturnUrl(returnUrl)
      window.setTimeout(() => window.location.assign(destination), prefersReducedMotion() ? 600 : COMPLETE_REDIRECT_MS)
    } catch (err) {
      creatingRef.current = false
      throw err
    }
  }

  const stepAnimation = exiting
    ? `animate-out fade-out fill-mode-forwards duration-200 ease-in ${direction === "forward" ? "slide-out-to-left-8" : "slide-out-to-right-8"}`
    : `animate-in fade-in duration-300 ease-out ${direction === "forward" ? "slide-in-from-right-8" : "slide-in-from-left-8"}`

  return (
    <div className="flex min-h-dvh flex-col bg-[#F5F5F3] text-[#20242B]">
      <header className="flex items-center justify-between gap-4 px-5 pt-5 md:px-8">
        <Link href="/" aria-label="EatinOut home">
          <Image src="/eatinout-logo.webp" alt="EatinOut" width={160} height={40} className="h-9 w-auto" priority />
        </Link>
        {!completed && (
          <Link
            href={signInHref}
            className="text-sm font-semibold text-[#20242B] underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        )}
      </header>

      <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5 px-5 pb-10 pt-6 md:pt-10">
        <OfferSummary offer={offer} />

        <p className="flex items-center gap-2 text-sm font-semibold text-[#176B4D]">
          <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Free means free. No card. No subscription.</span>
        </p>

        <div className="flex flex-col gap-2">
          <div
            className="h-1 w-full overflow-hidden rounded-full bg-[#E3E5E8]"
            role="progressbar"
            aria-label="Sign-up progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
          >
            <div
              className="h-full rounded-full bg-[#20242B] transition-[width] duration-300 ease-out motion-reduce:transition-none"
              style={{ width: `${progress}%` }}
            />
          </div>
          {!completed && (
            <div className="flex items-center justify-between text-xs font-medium text-[#5D636C]">
              {stepIndex > 0 && step !== "verify" ? (
                <button
                  type="button"
                  onClick={back}
                  className="-ml-1 flex items-center gap-1 rounded px-1 py-1 text-[#20242B] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#20242B]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Back
                </button>
              ) : (
                <span />
              )}
              <span>{`Step ${stepIndex + 1} of ${STEPS.length}`}</span>
            </div>
          )}
        </div>

        <section className="overflow-hidden rounded-xl border border-[#E3E5E8] bg-white p-5 shadow-sm sm:p-7">
          {completed ? (
            <CompletionState firstName={firstName} offer={offer} />
          ) : (
            <div key={step} className={`motion-reduce:animate-none ${stepAnimation}`}>
              {step === "verify" ? (
                <EmailOtpStep
                  email={email}
                  initialCooldownSeconds={cooldown}
                  onVerified={createAccount}
                  submittingLabel="Creating your free account..."
                  onChangeEmail={() => goTo("email", "back")}
                />
              ) : (
                <form onSubmit={submitStep} noValidate className="flex flex-col gap-5">
                  {step === "name" && (
                    <QuestionField
                      id="onboard-first-name"
                      title="What's your name?"
                      hint="Your first name and surname."
                      error={error}
                    >
                      <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1.5">
                          <span className="text-sm font-medium text-[#20242B]" aria-hidden="true">
                            First name
                          </span>
                          <input
                            ref={fieldRef}
                            id="onboard-first-name"
                            name="given-name"
                            autoComplete="given-name"
                            enterKeyHint="next"
                            value={firstName}
                            onChange={(e) => setFirstName(e.target.value)}
                            maxLength={255}
                            className={inputClassName}
                            aria-label="First name"
                            aria-invalid={Boolean(error) && !firstName.trim()}
                            aria-describedby="onboard-first-name-hint onboard-error"
                          />
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <label htmlFor="onboard-last-name" className="text-sm font-medium text-[#20242B]">
                            Surname
                          </label>
                          <input
                            id="onboard-last-name"
                            name="family-name"
                            autoComplete="family-name"
                            enterKeyHint="next"
                            value={lastName}
                            onChange={(e) => setLastName(e.target.value)}
                            maxLength={255}
                            className={inputClassName}
                            aria-invalid={Boolean(error) && Boolean(firstName.trim())}
                            aria-describedby="onboard-first-name-hint onboard-error"
                          />
                        </div>
                      </div>
                    </QuestionField>
                  )}

                  {step === "email" && (
                    <QuestionField
                      id="onboard-email"
                      title="What's your email address?"
                      hint="We'll send a code to confirm it's you."
                      error={error}
                    >
                      <input
                        ref={fieldRef}
                        id="onboard-email"
                        name="email"
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="next"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        maxLength={255}
                        className={inputClassName}
                        aria-invalid={Boolean(error)}
                        aria-describedby="onboard-email-hint onboard-error"
                      />
                    </QuestionField>
                  )}

                  {step === "password" && (
                    <QuestionField
                      id="onboard-password"
                      title="Let's keep your account secure."
                      hint="Create a password with at least 8 characters."
                      error={error}
                    >
                      <input
                        type="email"
                        name="username"
                        autoComplete="username"
                        value={email}
                        readOnly
                        hidden
                      />
                      <div className="relative">
                        <input
                          ref={fieldRef}
                          id="onboard-password"
                          name="new-password"
                          type={showPassword ? "text" : "password"}
                          autoComplete="new-password"
                          enterKeyHint="next"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className={`${inputClassName} pr-14`}
                          aria-invalid={Boolean(error)}
                          aria-describedby="onboard-password-hint onboard-error"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((value) => !value)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          aria-pressed={showPassword}
                          className="absolute inset-y-0 right-1 flex w-12 items-center justify-center rounded-md text-[#5D636C] hover:text-[#20242B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#20242B]"
                        >
                          {showPassword ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
                        </button>
                      </div>
                    </QuestionField>
                  )}

                  {step === "confirm" && (
                    <QuestionField
                      id="onboard-confirm-password"
                      title="Type it once more."
                      hint="Just to make sure there are no typos."
                      error={error}
                    >
                      <input
                        type="email"
                        name="username"
                        autoComplete="username"
                        value={email}
                        readOnly
                        hidden
                      />
                      <div className="relative">
                        <input
                          ref={fieldRef}
                          id="onboard-confirm-password"
                          name="confirm-password"
                          type={showConfirmPassword ? "text" : "password"}
                          autoComplete="new-password"
                          enterKeyHint="next"
                          value={confirmPassword}
                          onChange={(e) => {
                            setConfirmPassword(e.target.value)
                            setError(null)
                          }}
                          className={`${inputClassName} pr-14`}
                          aria-invalid={Boolean(error)}
                          aria-describedby="onboard-confirm-password-hint onboard-error"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword((value) => !value)}
                          aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                          aria-pressed={showConfirmPassword}
                          className="absolute inset-y-0 right-1 flex w-12 items-center justify-center rounded-md text-[#5D636C] hover:text-[#20242B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#20242B]"
                        >
                          {showConfirmPassword ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
                        </button>
                      </div>
                    </QuestionField>
                  )}

                  {step === "postcode" && (
                    <QuestionField
                      id="onboard-postcode"
                      title="Where do you eat out?"
                      hint="Your postcode helps us show offers near you."
                      error={error}
                    >
                      <input
                        ref={fieldRef}
                        id="onboard-postcode"
                        name="postal-code"
                        autoComplete="postal-code"
                        autoCapitalize="characters"
                        enterKeyHint="next"
                        value={zipCode}
                        onChange={(e) => setZipCode(e.target.value.toUpperCase())}
                        maxLength={10}
                        placeholder="e.g. SW1A 1AA"
                        className={`${inputClassName} uppercase tracking-wide`}
                        aria-invalid={Boolean(error)}
                        aria-describedby="onboard-postcode-hint onboard-error"
                      />
                    </QuestionField>
                  )}

                  {step === "terms" && (
                    <div className="flex flex-col gap-4">
                      <h1
                        ref={headingRef}
                        tabIndex={-1}
                        className="text-balance text-2xl font-bold leading-tight tracking-tight outline-none"
                      >
                        {`Almost there, ${firstName.trim()}.`}
                      </h1>
                      <div className="flex items-start gap-3 rounded-lg bg-[#F0F1F3] p-4">
                        <Checkbox
                          id="onboard-terms"
                          checked={agreeToTerms}
                          onCheckedChange={(checked) => {
                            setAgreeToTerms(checked === true)
                            setError(null)
                          }}
                          aria-invalid={Boolean(error)}
                          className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#20242B] data-[state=checked]:border-[#20242B] data-[state=checked]:bg-[#20242B]"
                        />
                        <label htmlFor="onboard-terms" className="text-sm leading-relaxed text-[#20242B]">
                          {"I agree to the "}
                          <Link href="/terms" target="_blank" className="font-semibold underline underline-offset-2">Terms</Link>
                          {" and "}
                          <Link href="/privacy" target="_blank" className="font-semibold underline underline-offset-2">Privacy Policy</Link>
                          .
                        </label>
                      </div>
                      <div className="flex items-start gap-3 px-4">
                        <Checkbox
                          id="onboard-marketing"
                          checked={marketingEmailConsent}
                          onCheckedChange={(checked) => setMarketingEmailConsent(checked === true)}
                          className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#9AA0A8] data-[state=checked]:border-[#20242B] data-[state=checked]:bg-[#20242B]"
                        />
                        <label htmlFor="onboard-marketing" className="text-sm leading-relaxed text-[#5D636C]">
                          Optional: email me new restaurant offers and giveaways. You can unsubscribe any time.
                        </label>
                      </div>
                      <ErrorMessage error={error} />
                    </div>
                  )}

                  <button type="submit" disabled={isSending || exiting} className={primaryButtonClassName}>
                    {step === "terms" ? (isSending ? "Sending your code..." : "Create my free account") : "Continue"}
                    {!isSending && <ArrowRight className="h-5 w-5" aria-hidden="true" />}
                  </button>
                </form>
              )}
            </div>
          )}
        </section>

        {!completed && (
          <p className="flex items-center justify-center gap-1.5 text-center text-xs text-[#5D636C]">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            {"Already have an account? "}
            <Link href={signInHref} className="font-semibold text-[#20242B] underline underline-offset-2">
              Sign in
            </Link>
          </p>
        )}
      </div>
    </div>
  )
}

function OfferSummary({ offer }: { offer: OnboardingOffer }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-[#E3E5E8] bg-white p-3 shadow-sm">
      <MerchantLogo
        name={offer.merchantName}
        src={offer.merchantLogoUrl}
        sizes="48px"
        className="h-12 w-12 shrink-0 rounded-lg"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="truncate text-xs font-semibold uppercase tracking-wider text-[#5D636C]">{offer.merchantName}</p>
        <p className="truncate text-sm font-semibold text-[#20242B]">{offer.offerTitle}</p>
      </div>
      <span className="flex shrink-0 items-center gap-1 rounded-md bg-[#176B4D]/10 px-2 py-1 text-xs font-bold text-[#176B4D]">
        <Tag className="h-3 w-3" aria-hidden="true" />
        {offer.dealLabel}
      </span>
    </div>
  )
}

function QuestionField({
  id,
  title,
  hint,
  error,
  children,
}: {
  id: string
  title: string
  hint: string
  error: string | null
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-3">
      <label htmlFor={id} className="text-balance text-2xl font-bold leading-tight tracking-tight">
        {title}
      </label>
      <p id={`${id}-hint`} className="-mt-1 text-sm leading-relaxed text-[#5D636C]">
        {hint}
      </p>
      {children}
      <ErrorMessage error={error} />
    </div>
  )
}

function ErrorMessage({ error }: { error: string | null }) {
  return (
    <div aria-live="polite" className="min-h-5">
      {error && (
        <p id="onboard-error" className="text-sm font-medium text-[#C41A15]">
          {error}
        </p>
      )}
    </div>
  )
}

function CompletionState({ firstName, offer }: { firstName: string; offer: OnboardingOffer }) {
  return (
    <div className="flex flex-col items-center gap-4 py-6 text-center" role="status">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#176B4D] text-white animate-in zoom-in-50 fade-in duration-300 ease-out motion-reduce:animate-none">
        <Check className="h-8 w-8 animate-in fade-in zoom-in-75 delay-150 duration-300 fill-mode-both motion-reduce:animate-none" aria-hidden="true" />
      </span>
      <div className="flex flex-col gap-1 animate-in fade-in slide-in-from-bottom-2 delay-200 duration-300 fill-mode-both motion-reduce:animate-none">
        <p className="text-2xl font-bold tracking-tight">{`You're in, ${firstName.trim()}.`}</p>
        <p className="text-sm leading-relaxed text-[#5D636C]">
          {`Taking you back to your ${offer.merchantName} offer...`}
        </p>
      </div>
    </div>
  )
}
