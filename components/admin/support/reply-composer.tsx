"use client"

import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { Loader2, Send } from "lucide-react"
import { toast } from "react-toastify"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import {
  describeError,
  supportFetch,
  SupportRequestError,
  type ConversationDetail,
  type SenderVerification,
} from "@/lib/support/client"

const MAX_LENGTH = 10_000

interface Props {
  conversationId: string
  recipient: string
  verification: SenderVerification
  onSent: (detail: ConversationDetail) => Promise<void>
}

export function ReplyComposer({ conversationId, recipient, verification, onSent }: Props) {
  const textareaId = useId()
  const confirmId = useId()
  const [body, setBody] = useState("")
  const [confirmed, setConfirmed] = useState(false)
  const blocked = verification === "failed" && !confirmed
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One ID per reply. It is kept after a failure, so pressing Send again retries the same reply
  // and the server can guarantee it is never delivered twice.
  const requestId = useRef<string>(crypto.randomUUID())

  async function send(event?: FormEvent) {
    event?.preventDefault()
    if (sending || blocked || !body.trim()) return

    setSending(true)
    setError(null)
    try {
      const result = await supportFetch<ConversationDetail & { duplicate: boolean }>(
        `/api/admin/support/conversations/${conversationId}/reply`,
        { method: "POST", body: JSON.stringify({ body, clientRequestId: requestId.current }) },
      )
      requestId.current = crypto.randomUUID()
      setBody("")
      toast.success(result.duplicate ? "This reply had already been sent." : "Reply sent.")
      await onSent(result)
    } catch (sendError) {
      setError(describeError(sendError))
      if (sendError instanceof SupportRequestError && sendError.code === "reply_body_required") {
        requestId.current = crypto.randomUUID()
      }
    } finally {
      setSending(false)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void send()
  }

  return (
    <form onSubmit={send} className="flex shrink-0 flex-col gap-2 border-t bg-background p-3">
      <label htmlFor={textareaId} className="text-xs text-muted-foreground">
        Reply to <span className="font-medium text-foreground">{recipient}</span> as info@eatinout.com
        {verification === "unknown" && " · sender not verified, don't include account details"}
      </label>
      <Textarea
        id={textareaId}
        value={body}
        onChange={(event) => {
          setBody(event.target.value)
          if (error) setError(null)
        }}
        onKeyDown={onKeyDown}
        placeholder="Write your reply…"
        maxLength={MAX_LENGTH}
        rows={4}
        disabled={sending}
        className="resize-y text-sm leading-relaxed"
      />
      {verification === "failed" && (
        <div className="flex items-start gap-2 text-sm leading-relaxed">
          <Checkbox
            id={confirmId}
            checked={confirmed}
            onCheckedChange={(value) => setConfirmed(value === true)}
            disabled={sending}
            className="mt-0.5"
          />
          <label htmlFor={confirmId} className="text-muted-foreground">
            {"I understand this sender failed authentication, and my reply contains no account details."}
          </label>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm leading-relaxed text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {body.length > MAX_LENGTH - 500 ? `${MAX_LENGTH - body.length} characters left · ` : ""}
          Ctrl/Cmd + Enter to send
        </span>
        <Button type="submit" size="sm" disabled={sending || blocked || !body.trim()}>
          {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : <Send className="mr-1.5 h-4 w-4" aria-hidden />}
          {sending ? "Sending…" : "Send reply"}
        </Button>
      </div>
    </form>
  )
}
