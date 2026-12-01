import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Messages } from '../i18n/messages'
import type { BookingLabels } from './messages'
import type { BookingClient, Resource } from './transport'
import {
  initialWindow,
  iso,
  overlaps,
  windowErrors,
  type LocalWindow,
} from './time'

type Props = {
  resources: Resource[]
  client: BookingClient
  t: BookingLabels
  text: Messages['resources']
  open: (resource: Resource, window?: LocalWindow) => void
}

async function availableVehicles(
  resources: Resource[],
  client: BookingClient,
  window: LocalWindow,
  signal: AbortSignal,
) {
  const vehicles = resources.filter((r) => r.kind === 'vehicle')
  const queue = vehicles.values()
  const free = new Set<Resource>()
  let incomplete = false
  const from = iso(window.start),
    to = iso(window.end)
  const start = Date.parse(from),
    end = Date.parse(to)
  async function checkNext() {
    for (const vehicle of queue) {
      if (signal.aborted) break
      try {
        const { busyIntervals } = await client.availability(
          vehicle,
          from,
          to,
          signal,
        )
        if (!busyIntervals.some((slot) => overlaps(slot, start, end)))
          free.add(vehicle)
      } catch {
        incomplete = true
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(4, vehicles.length) }, checkNext),
  )
  return {
    matches: vehicles.filter((vehicle) => free.has(vehicle)),
    incomplete,
  }
}

export function ResourceList({ resources, client, t, text, open }: Props) {
  const form = useRef<HTMLFormElement>(null)
  const [window, setWindow] = useState(initialWindow)
  const [browsing, setBrowsing] = useState(true)
  const [attempted, setAttempted] = useState(false)
  const [query, setQuery] = useState<LocalWindow>()
  const [result, setResult] = useState<{
    query: LocalWindow
    client: BookingClient
    resources: Resource[]
    matches: Resource[]
    incomplete: boolean
  }>()
  useEffect(() => {
    if (!query) return
    const controller = new AbortController()
    void availableVehicles(resources, client, query, controller.signal).then(
      (outcome) => {
        if (!controller.signal.aborted)
          setResult({ query, resources, client, ...outcome })
      },
    )
    return () => controller.abort()
  }, [query, resources, client])
  const current =
    query &&
    result?.query === query &&
    result.resources === resources &&
    result.client === client
      ? result
      : undefined
  const canSearch = resources.some((r) => r.kind === 'vehicle')
  const showAll = !canSearch || browsing
  const errors = windowErrors(window, t)
  function validWindow() {
    const latest = windowErrors(window, t)
    if (!latest.start && !latest.end) return true
    setAttempted(true)
    setQuery(undefined)
    const invalid = form.current?.elements.namedItem(
      latest.start ? 'start' : 'end',
    )
    if (invalid instanceof HTMLInputElement) invalid.focus()
    return false
  }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAttempted(true)
    setBrowsing(false)
    if (!validWindow()) return
    setQuery({ ...window })
  }
  return (
    <>
      {canSearch && (
        <form
          ref={form}
          className="book-form book-fleet"
          onSubmit={search}
          noValidate
        >
          <h2>{t.fleetTitle}</h2>
          <p>{t.timezone}</p>
          <div className="book-fleet-fields">
            {(['start', 'end'] as const).map((field) => {
              const error = attempted && errors[field]
              return (
                <div key={field}>
                  <label htmlFor={'fleet-' + field}>
                    {field === 'start' ? t.pickup : t.dropoff}
                  </label>
                  <input
                    id={'fleet-' + field}
                    name={field}
                    type="datetime-local"
                    required
                    aria-invalid={!!error}
                    aria-describedby={
                      error ? 'fleet-' + field + '-error' : undefined
                    }
                    value={window[field]}
                    onChange={(event) => {
                      setWindow({ ...window, [field]: event.target.value })
                      setQuery(undefined)
                      setBrowsing(false)
                    }}
                  />
                  {error && (
                    <p
                      className="book-field-error"
                      id={'fleet-' + field + '-error'}
                    >
                      {error}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
          <div className="book-actions">
            <button type="submit" disabled={!!query && !current}>
              {t.fleetSearch}
            </button>
            {!showAll && (
              <button
                className="secondary"
                type="button"
                onClick={() => {
                  setBrowsing(true)
                  setQuery(undefined)
                  setAttempted(false)
                }}
              >
                {t.browseAll}
              </button>
            )}
          </div>
        </form>
      )}
      {!showAll && query && (
        <div role="status">
          {!current ? (
            <p>{text.loading}</p>
          ) : (
            <>
              {current.incomplete && <p>{t.fleetIncomplete}</p>}
              {current.matches.length ? (
                <h2>{t.fleetMatches}</h2>
              ) : (
                !current.incomplete && <p>{t.fleetEmpty}</p>
              )}
            </>
          )}
        </div>
      )}
      <div className="book-grid">
        {showAll && !resources.length && <p>{text.noResources}</p>}
        {(showAll ? resources : current?.matches || []).map((r) => (
          <button
            key={r.key}
            className="book-resource"
            onClick={() => {
              if (showAll || validWindow()) open(r, showAll ? undefined : query)
            }}
          >
            <strong>{r.name}</strong>
            <span>
              {r.approvalMode === 'automatic'
                ? text.instantPolicy
                : r.approvalMode === 'manual'
                  ? t.pendingPolicy
                  : t.unknown}
            </span>
          </button>
        ))}
      </div>
    </>
  )
}
