"use client"

import { useState, type ChangeEvent, type FormEvent } from "react"
import { CheckCircle2, Loader2 } from "lucide-react"
import { ContactHoneypot } from "@/components/contact/contact-honeypot"
import { contactEnquirySchema, ENQUIRY_TYPE_LABELS } from "@/lib/contact/contact-enquiry"

export interface ContactPrefill {
  name: string
  email: string
}

type Topic = keyof typeof ENQUIRY_TYPE_LABELS | "restaurant"
type FieldName = "name" | "email" | "topic" | "message" | "restaurantName" | "location" | "phone"

const TOPICS: { value: Topic; label: string }[] = [
  ...Object.entries(ENQUIRY_TYPE_LABELS).map(([value, label]) => ({ value: value as Topic, label })),
  { value: "restaurant", label: "Restaurant partnership" },
]

const CALENDLY_URL = "https://calendly.com/nandani-antheminfotech/new-meeting"

const inputClass =
  "h-12 w-full rounded-lg border border-[#DADDE2] bg-white px-4 text-base text-[#20242B] outline-none transition-[border-color,box-shadow] placeholder:text-[#9AA0A8] focus:border-[#20242B] focus:ring-4 focus:ring-[#20242B]/10 read-only:bg-[#F0F1F3] read-only:text-[#5D636C] aria-[invalid=true]:border-[#EB221C] aria-[invalid=true]:ring-[#EB221C]/10"

interface FieldProps {
  id: FieldName
  label: string
  error?: string
  hint?: string
  children: React.ReactNode
}

function Field({ id, label, error, hint, children }: FieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-semibold text-[#20242B]">
        {label}
      </label>
      {children}
      {hint && !error ? (
        <p id={`${id}-hint`} className="text-sm text-[#5D636C]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-sm font-medium text-[#C21A15]">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export function ContactForm({ prefill }: { prefill: ContactPrefill | null }) {
  const [values, setValues] = useState({
    name: prefill?.name ?? "",
    email: prefill?.email ?? "",
    topic: "" as Topic | "",
    message: "",
    restaurantName: "",
    location: "",
    phone: "",
    website: "",
  })
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState<{ reference: string | null; email: string } | null>(null)

  const isRestaurant = values.topic === "restaurant"

  const update = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = event.target
    setValues((current) => ({ ...current, [name]: value }))
    setErrors((current) => ({ ...current, [name]: undefined }))
  }

  const describedBy = (id: FieldName, hasHint = false) =>
    errors[id] ? `${id}-error` : hasHint ? `${id}-hint` : undefined

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    if (!values.topic) {
      setErrors({ topic: "Choose a topic" })
      return
    }

    const payload = isRestaurant
      ? {
          type: "restaurant" as const,
          name: values.name,
          email: values.email,
          phone: values.phone,
          restaurantName: values.restaurantName,
          location: values.location,
          message: values.message,
        }
      : {
          type: "user" as const,
          name: values.name,
          email: values.email,
          enquiryType: values.topic,
          message: values.message,
        }

    const parsed = contactEnquirySchema.safeParse(payload)
    if (!parsed.success) {
      const next: Partial<Record<FieldName, string>> = {}
      for (const issue of parsed.error.issues) {
        const key = (issue.path[0] === "enquiryType" ? "topic" : issue.path[0]) as FieldName
        next[key] ??= issue.message
      }
      setErrors(next)
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch("/api/send-contact-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...parsed.data, website: values.website }),
      })
      const data = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string; reference?: string }
      if (!res.ok || !data.success) {
        setFormError(data.message || "We couldn't send your message. Please try again.")
        return
      }
      setSent({ reference: data.reference ?? null, email: parsed.data.email })
    } catch {
      setFormError("We couldn't reach our servers. Check your connection and try again.")
    } finally {
      setSubmitting(false)
    }
  }

  if (sent) {
    return (
      <section
        aria-live="polite"
        className="flex flex-col gap-4 rounded-xl border border-[#E3E5E8] bg-white p-6 shadow-sm sm:p-8"
      >
        <CheckCircle2 className="h-8 w-8 text-[#176B4D]" aria-hidden="true" />
        <h2 className="text-balance text-2xl font-bold tracking-tight">Message sent</h2>
        <p className="leading-relaxed text-[#5D636C]">
          Thanks, we&apos;ve got it. We&apos;ll reply to <span className="font-semibold text-[#20242B]">{sent.email}</span>.
        </p>
        {sent.reference ? (
          <p className="rounded-lg bg-[#F0F1F3] px-4 py-3 text-sm leading-relaxed">
            Your reference is <span className="font-mono font-semibold">{sent.reference}</span>. Quote it if you
            email us about this.
          </p>
        ) : null}
        <button
          type="button"
          onClick={() => {
            setSent(null)
            setValues((current) => ({ ...current, topic: "", message: "", restaurantName: "", location: "", phone: "" }))
          }}
          className="self-start text-sm font-semibold underline underline-offset-4 hover:no-underline"
        >
          Send another message
        </button>
      </section>
    )
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      aria-busy={submitting}
      className="flex flex-col gap-5 rounded-xl border border-[#E3E5E8] bg-white p-6 shadow-sm sm:p-8"
    >
      {prefill ? (
        <p className="rounded-lg bg-[#F0F1F3] px-4 py-3 text-sm leading-relaxed text-[#5D636C]">
          Signed in as <span className="font-semibold text-[#20242B]">{prefill.email}</span>. We&apos;ll link this
          message to your account.
        </p>
      ) : null}

      <Field id="topic" label="What's it about?" error={errors.topic}>
        <select
          id="topic"
          name="topic"
          value={values.topic}
          onChange={update}
          aria-invalid={Boolean(errors.topic)}
          aria-describedby={describedBy("topic")}
          className={`${inputClass} appearance-none bg-[url("data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='16'%20height='16'%20fill='none'%20stroke='%235D636C'%20stroke-width='2'%3E%3Cpath%20d='m4%206%204%204%204-4'/%3E%3C/svg%3E")] bg-[right_1rem_center] bg-no-repeat pr-10`}
        >
          <option value="" disabled>
            Choose a topic
          </option>
          {TOPICS.map((topic) => (
            <option key={topic.value} value={topic.value}>
              {topic.label}
            </option>
          ))}
        </select>
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="name" label={isRestaurant ? "Contact name" : "Your name"} error={errors.name}>
          <input
            id="name"
            name="name"
            autoComplete="name"
            value={values.name}
            onChange={update}
            aria-invalid={Boolean(errors.name)}
            aria-describedby={describedBy("name")}
            className={inputClass}
          />
        </Field>
        <Field id="email" label="Email" error={errors.email}>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            value={values.email}
            onChange={update}
            readOnly={Boolean(prefill)}
            aria-invalid={Boolean(errors.email)}
            aria-describedby={describedBy("email")}
            className={inputClass}
          />
        </Field>
      </div>

      {isRestaurant ? (
        <>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field id="restaurantName" label="Restaurant or venue" error={errors.restaurantName}>
              <input
                id="restaurantName"
                name="restaurantName"
                autoComplete="organization"
                value={values.restaurantName}
                onChange={update}
                aria-invalid={Boolean(errors.restaurantName)}
                aria-describedby={describedBy("restaurantName")}
                className={inputClass}
              />
            </Field>
            <Field id="location" label="Town or city" error={errors.location}>
              <input
                id="location"
                name="location"
                autoComplete="address-level2"
                value={values.location}
                onChange={update}
                aria-invalid={Boolean(errors.location)}
                aria-describedby={describedBy("location")}
                className={inputClass}
              />
            </Field>
          </div>
          <Field id="phone" label="Phone number" error={errors.phone}>
            <input
              id="phone"
              name="phone"
              type="tel"
              autoComplete="tel"
              inputMode="tel"
              value={values.phone}
              onChange={update}
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={describedBy("phone")}
              className={inputClass}
            />
          </Field>
        </>
      ) : null}

      <Field id="message" label="Message" error={errors.message} hint={`${values.message.length}/5000`}>
        <textarea
          id="message"
          name="message"
          rows={6}
          maxLength={5000}
          value={values.message}
          onChange={update}
          aria-invalid={Boolean(errors.message)}
          aria-describedby={describedBy("message", true)}
          className={`${inputClass} h-auto min-h-36 resize-y py-3 leading-relaxed`}
        />
      </Field>

      <ContactHoneypot value={values.website} onChange={update} />

      {formError ? (
        <p role="alert" className="rounded-lg border border-[#F5C2C0] bg-[#FDF1F0] px-4 py-3 text-sm font-medium text-[#C21A15]">
          {formError}
        </p>
      ) : null}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="submit"
          disabled={submitting}
          className="flex h-12 items-center justify-center gap-2 rounded-lg bg-[#20242B] px-8 text-base font-semibold text-white transition-[background-color,transform] hover:bg-[#2E333C] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#20242B] focus-visible:ring-offset-2 disabled:opacity-60"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {submitting ? "Sending…" : "Send message"}
        </button>
        {isRestaurant ? (
          <a
            href={CALENDLY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm font-semibold underline underline-offset-4 hover:no-underline"
          >
            Or book a call with our team
          </a>
        ) : null}
      </div>
    </form>
  )
}
