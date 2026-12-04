import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Building2, CalendarSearch, Car, ChevronRight } from 'lucide-react'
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
  const [expanded, setExpanded] = useState(false)
  const [kind, setKind] = useState<'all' | 'venue' | 'vehicle'>('all')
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
    void availableVehicles(resources, client, query, controller.signal).then((outcome) => {
      if (!controller.signal.aborted) setResult({ query, resources, client, ...outcome })
    })
    return () => controller.abort()
  }, [query, resources, client])
  const matches = result?.client === client && result.resources === resources ? result : undefined
  const searching = !!query && matches?.query !== query
  const stale =
    !!matches && (window.start !== matches.query.start || window.end !== matches.query.end)
  const vehicles = resources.filter((r) => r.kind === 'vehicle')
  const venues = resources.filter((r) => r.kind === 'venue')
  const grouped = vehicles.length > 0 && venues.length > 0
  const canSearch = vehicles.length > 0
  const errors = windowErrors(window, t)

  function browse(next: typeof kind) {
    setKind(next)
    setResult(undefined)
    setQuery(undefined)
    setAttempted(false)
  }
  function validWindow() {
    const latest = windowErrors(window, t)
    if (!latest.start && !latest.end) return true
    setAttempted(true)
    setExpanded(true)
    const invalid = form.current?.elements.namedItem(latest.start ? 'start' : 'end')
    if (invalid instanceof HTMLInputElement) {
      if (expanded) invalid.focus()
      else requestAnimationFrame(() => invalid.focus())
    }
    return false
  }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAttempted(true)
    if (!validWindow()) return
    setKind('vehicle')
    setQuery({ ...window })
  }
  function cards(items: Resource[]) {
    return (
      <div className="book-grid">
        {items.map((resource) => {
          const Icon = resource.kind === 'vehicle' ? Car : Building2
          return (
            <button
              key={resource.key}
              className="book-resource"
              disabled={stale || searching}
              onClick={() => {
                if (!matches || validWindow()) open(resource, matches?.query)
              }}
            >
              <Icon aria-hidden="true" size={18} strokeWidth={1.75} />
              <strong>{resource.name}</strong>
              {resource.approvalMode === 'manual' && <small>{t.reviewRequired}</small>}
              {!resource.approvalMode && <small>{t.unknown}</small>}
              <ChevronRight aria-hidden="true" size={16} />
            </button>
          )
        })}
      </div>
    )
  }
  return (
    <>
      {canSearch && (
        <div className="book-toolbar">
          {grouped && (
            <div className="book-tabs" role="group" aria-label={text.chooseResource}>
              {(
                [
                  ['all', t.filterAll, resources.length],
                  ['venue', t.filterVenues, venues.length],
                  ['vehicle', t.filterVehicles, vehicles.length],
                ] as const
              ).map(([key, label, count]) => (
                <button key={key} aria-pressed={kind === key} onClick={() => browse(key)}>
                  {label} <small>{count}</small>
                </button>
              ))}
            </div>
          )}
          <button
            className="book-btn secondary book-finder-toggle"
            aria-expanded={expanded}
            aria-controls="fleet-filter"
            onClick={() => setExpanded(!expanded)}
          >
            <CalendarSearch size={16} aria-hidden="true" />
            {t.fleetTitle}
          </button>
        </div>
      )}
      {canSearch && (
        <div id="fleet-filter" hidden={!expanded}>
          <form ref={form} className="book-fleet" onSubmit={search} noValidate>
            {(['start', 'end'] as const).map((field) => {
              const error = attempted && errors[field]
              return (
                <div key={field}>
                  <label htmlFor={'fleet-' + field}>
                    {field === 'start' ? t.pickup : t.dropoff}
                  </label>
                  <input
                    className="book-input"
                    id={'fleet-' + field}
                    name={field}
                    type="datetime-local"
                    required
                    aria-invalid={!!error}
                    aria-describedby={error ? 'fleet-' + field + '-error' : undefined}
                    value={window[field]}
                    onChange={(event) => {
                      setWindow({ ...window, [field]: event.target.value })
                      setQuery(undefined)
                    }}
                  />
                  {error && (
                    <p className="book-field-error" id={'fleet-' + field + '-error'}>
                      {error}
                    </p>
                  )}
                </div>
              )
            })}
            <div className="book-actions">
              <button className="book-btn primary" type="submit" disabled={searching}>
                {t.fleetSearch}
              </button>
              <button
                className="book-btn ghost"
                type="button"
                onClick={() => {
                  browse('all')
                  setWindow(initialWindow())
                }}
              >
                {matches || query ? t.browseAll : t.reset}
              </button>
            </div>
          </form>
        </div>
      )}
      {(searching || matches) && (
        <div role="status">
          {searching ? (
            <p>{text.loading}</p>
          ) : stale ? (
            <p>{t.searchAgain}</p>
          ) : (
            <>
              {matches?.incomplete && <p>{t.fleetIncomplete}</p>}
              {matches?.matches.length ? (
                <h2>{t.fleetMatches}</h2>
              ) : (
                !matches?.incomplete && <p>{t.fleetEmpty}</p>
              )}
            </>
          )}
        </div>
      )}
      {!resources.length && <p>{text.noResources}</p>}
      {matches ? (
        cards(matches.matches)
      ) : grouped && kind === 'all' ? (
        <>
          <section>
            <h2 className="book-group-label">
              {t.filterVenues} ({venues.length})
            </h2>
            {cards(venues)}
          </section>
          <section>
            <h2 className="book-group-label">
              {t.filterVehicles} ({vehicles.length})
            </h2>
            {cards(vehicles)}
          </section>
          {cards(resources.filter((r) => !r.kind))}
        </>
      ) : (
        cards(grouped && kind !== 'all' ? resources.filter((r) => r.kind === kind) : resources)
      )}
    </>
  )
}
