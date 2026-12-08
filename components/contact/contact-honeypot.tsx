import type { ChangeEvent } from "react"

interface ContactHoneypotProps {
  value: string
  onChange: (event: ChangeEvent<HTMLInputElement>) => void
}

/** Hidden from people and assistive tech; automated form fillers tend to complete it. */
export function ContactHoneypot({ value, onChange }: ContactHoneypotProps) {
  return (
    <div className="hidden" aria-hidden="true">
      <label htmlFor="website">Leave this field empty</label>
      <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" value={value} onChange={onChange} />
    </div>
  )
}
