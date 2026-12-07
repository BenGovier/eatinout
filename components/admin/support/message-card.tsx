"use client"

import { useState } from "react"
import { formatDateTime } from "@/lib/support/format"
import { AlertTriangle, Bot, Loader2, Paperclip, RefreshCw, ShieldQuestion } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DeliveryBadge } from "@/components/admin/support/status-badge"
import type { SupportMessage } from "@/lib/support/client"
import { cn } from "@/lib/utils"
import { describeAuthResult } from "@/lib/support/verification"

/**
 * Renders untrusted email HTML in a fully sandboxed iframe: no scripts, no forms, no same-origin
 * access, and a CSP that blocks every network request, so tracking pixels and remote content never load.
 */
function SafeHtmlFrame({ html, title }: { html: string; title: string }) {
  const document = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><base target="_blank"><style>body{font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;margin:8px;word-break:break-word}img{max-width:100%;height:auto}</style></head><body>${html}</body></html>`
  return <iframe title={title} sandbox="" srcDoc={document} referrerPolicy="no-referrer" className="h-96 w-full rounded border bg-card" />
}

function formatSize(bytes: number | null) {
  if (bytes === null) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

interface Props {
  message: SupportMessage
  onRecover?: (messageId: string) => void
  recovering?: boolean
  recoverDisabled?: boolean
}

export function MessageCard({ message, onRecover, recovering = false, recoverDisabled = false }: Props) {
  const [showHtml, setShowHtml] = useState(false)
  const outbound = message.direction === "outbound"
  const hasBody = Boolean(message.text.trim() || message.html)
  const sender = outbound
    ? `${message.sentBy?.name ?? "EatinOut"} (as ${message.fromEmail})`
    : message.fromName
      ? `${message.fromName} <${message.fromEmail}>`
      : message.fromEmail

  return (
    <article
      className={cn(
        "flex flex-col gap-2 rounded-lg border p-3 md:p-4",
        outbound ? "border-primary/25 bg-primary/5 md:ml-16" : "bg-card shadow-sm md:mr-16",
      )}
      aria-label={`${outbound ? "Reply" : "Message"} from ${sender}`}
    >
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-xs font-medium",
            outbound ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
          )}
        >
          {outbound ? "Sent" : "Received"}
        </span>
        <span className="min-w-0 truncate font-medium">{sender}</span>
        <time dateTime={message.createdAt} className="text-xs text-muted-foreground">
          {formatDateTime(message.createdAt)}
        </time>
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          {message.isAutoReply && (
            <Badge variant="secondary" className="gap-1 font-normal">
              <Bot className="h-3 w-3" aria-hidden /> Automated
            </Badge>
          )}
          {!outbound && message.verification === "failed" && (
            <Badge variant="destructive" className="gap-1 font-normal">
              <AlertTriangle className="h-3 w-3" aria-hidden /> Failed authentication
            </Badge>
          )}
          {!outbound && message.verification === "unknown" && (
            <Badge variant="outline" className="gap-1 font-normal text-muted-foreground">
              <ShieldQuestion className="h-3 w-3" aria-hidden /> Not verified
            </Badge>
          )}
          {outbound && <DeliveryBadge status={message.deliveryStatus} />}
        </span>
      </header>

      {showHtml && message.html ? (
        <SafeHtmlFrame html={message.html} title={`Original formatting of message from ${sender}`} />
      ) : hasBody ? (
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{message.text}</p>
      ) : (
        <p className="text-sm italic leading-relaxed text-muted-foreground">
          {message.contentMissing ? "The content of this email wasn't retrieved." : "(no text content)"}
        </p>
      )}

      {!outbound && message.contentMissing && onRecover && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed p-2 text-sm">
          <span className="text-muted-foreground">
            {hasBody ? "The subject wasn't retrieved." : "Fetch the original email again from Resend."}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={recoverDisabled}
            onClick={() => onRecover(message.id)}
          >
            {recovering ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden />
            )}
            {recovering ? "Retrieving…" : "Retrieve from Resend"}
          </Button>
        </div>
      )}

      {message.attachments.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Attachments">
          {message.attachments.map((attachment) => (
            <li key={attachment.id}>
              <a
                href={`/api/admin/support/attachments/${attachment.id}`}
                download
                rel="noopener"
                className={cn(
                  "flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs hover:bg-muted",
                  attachment.isRisky && "border-destructive/50 text-destructive",
                )}
                title={attachment.isRisky ? "Potentially dangerous file type. Only open if you trust the sender." : undefined}
              >
                {attachment.isRisky ? <AlertTriangle className="h-3 w-3" aria-hidden /> : <Paperclip className="h-3 w-3" aria-hidden />}
                <span className="max-w-48 truncate">{attachment.filename ?? "attachment"}</span>
                <span className="text-muted-foreground">{formatSize(attachment.size)}</span>
                {attachment.isRisky && <span className="sr-only">(potentially dangerous file type)</span>}
              </a>
            </li>
          ))}
        </ul>
      )}

      <footer className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        {!outbound && message.html && (
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => setShowHtml((value) => !value)}>
            {showHtml ? "Show plain text" : "Show original formatting"}
          </button>
        )}
        {!outbound && (
          <span>
            SPF {describeAuthResult(message.authentication.spf)} · DKIM {describeAuthResult(message.authentication.dkim)} ·
            DMARC {describeAuthResult(message.authentication.dmarc)}
          </span>
        )}
        {outbound && message.deliveryErrorCode && <span className="text-destructive">Error: {message.deliveryErrorCode}</span>}
      </footer>
    </article>
  )
}
