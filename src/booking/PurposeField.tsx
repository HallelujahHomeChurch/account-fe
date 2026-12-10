import { useEffect, useRef, useState, type TextareaHTMLAttributes } from 'react'
import type { BookingClient } from './transport'

type Props = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  client: BookingClient
  value: string
  update: (value: string) => void
  acceptLabel: string
}

export function PurposeField({ client, value, update, acceptLabel, ...input }: Props) {
  const field = useRef<HTMLTextAreaElement>(null)
  const [history, setHistory] = useState<{ client: BookingClient; values: string[] }>()
  const [composing, setComposing] = useState(false)
  useEffect(() => {
    if (client.identity.kind !== 'member') return
    const controller = new AbortController()
    void client
      .history(undefined, controller.signal)
      .then(({ reservations }) => {
        if (controller.signal.aborted) return
        const byCreation = [...reservations].sort(
          (a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0),
        )
        setHistory({
          client,
          values: byCreation.flatMap((row) => (row.purpose?.trim() ? [row.purpose.trim()] : [])),
        })
      })
      .catch(() => {})
    return () => controller.abort()
  }, [client])
  const suggestion =
    !composing && history?.client === client
      ? history.values.find((purpose) => purpose !== value && purpose.startsWith(value))
      : undefined
  const accept = () => {
    if (!suggestion) return
    update(suggestion)
    field.current?.focus()
  }
  return (
    <div className="book-purpose-field">
      <textarea
        ref={field}
        {...input}
        value={value}
        autoComplete="off"
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onChange={(event) => update(event.target.value)}
        onScroll={(event) => {
          const overlay = event.currentTarget.nextElementSibling
          if (overlay) overlay.scrollTop = event.currentTarget.scrollTop
        }}
        onKeyDown={(event) => {
          if (suggestion && event.key === 'Tab' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            accept()
          }
        }}
      />
      {suggestion && (
        <div className="book-purpose-overlay">
          <span aria-hidden="true">{value}</span>
          <button
            type="button"
            tabIndex={-1}
            aria-label={acceptLabel + ' · ' + suggestion}
            onClick={accept}
          >
            {suggestion.slice(value.length)} <kbd>Tab</kbd>
          </button>
        </div>
      )}
    </div>
  )
}
