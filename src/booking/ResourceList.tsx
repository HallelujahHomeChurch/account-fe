import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CalendarSearch, ChevronRight } from 'lucide-react'
import { BookingTimeField } from './BookingTimeField'
import { ResourceCover } from './ResourcePhotos'
import type { Messages } from '../i18n/messages'
import type { BookingLabels } from './messages'
import { equipmentCodes, type BookingClient, type Resource, type Equipment } from './transport'
import { ResourceFacilities } from './ResourceFacilities'
import { bookingFeedback } from './feedback'
import {
  initialWindow,
  iso,
  overlaps,
  windowErrors,
  type LocalWindow,
} from './time'

export interface SearchFilters extends LocalWindow {
  kind: 'venue' | 'vehicle'
  minCapacity: string
  equipment: Equipment[]
}
type Query = { filters: SearchFilters; cursors: string[] }
type Props = {
  resources: Resource[]
  client: BookingClient
  t: BookingLabels
  text: Messages['resources']
  open: (resource: Resource, filters?: SearchFilters) => void
  previous?: SearchFilters
  signIn?: () => void
}

async function availableLineVehicles(
  resources: Resource[],
  client: BookingClient,
  window: LocalWindow,
  signal: AbortSignal,
) {
  const vehicles = resources.filter((r) => r.kind === 'vehicle' && !r.temporaryUnavailable)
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

async function searchPage(resources: Resource[], client: BookingClient, query: Query, signal: AbortSignal) {
  const { filters, cursors } = query
  if (client.identity.kind === 'liff')
    return availableLineVehicles(resources, client, filters, signal)
  const page = await client.searchResources({
    from: iso(filters.start), to: iso(filters.end), kind: filters.kind,
    minCapacity: filters.minCapacity ? Number(filters.minCapacity) : undefined,
    equipment: filters.equipment, cursor: cursors.at(-1),
  }, signal)
  return { matches: page.items, nextCursor: page.nextCursor }
}

export function ResourceList({ resources, client, t, text, open, previous, signIn }: Props) {
  const form = useRef<HTMLFormElement>(null)
  const vehicles = resources.filter((r) => r.kind === 'vehicle')
  const venues = resources.filter((r) => r.kind === 'venue')
  const grouped = vehicles.length > 0 && venues.length > 0
  const line = client.identity.kind === 'liff'
  const canSearch = vehicles.length > 0 || (!line && venues.length > 0)
  const defaults = (): SearchFilters => ({
    ...initialWindow(), kind: line || !venues.length ? 'vehicle' : 'venue',
    minCapacity: '', equipment: [],
  })
  const [filters, setFilters] = useState<SearchFilters>(() => previous || defaults())
  const [expanded, setExpanded] = useState(!!previous)
  const [kind, setKind] = useState<'all' | 'venue' | 'vehicle'>(previous?.kind || 'all')
  const [attempted, setAttempted] = useState(false)
  const [query, setQuery] = useState<Query | undefined>(() =>
    previous ? { filters: previous, cursors: [] } : undefined,
  )
  const [result, setResult] = useState<{
    query: Query
    client: BookingClient
    resources: Resource[]
    matches: Resource[]
    incomplete?: boolean
    nextCursor?: string
    error?: string
  }>()
  useEffect(() => {
    if (!query) return
    const controller = new AbortController()
    const source = { query, resources, client }
    void searchPage(resources, client, query, controller.signal)
      .then((outcome) => {
        if (!controller.signal.aborted) setResult({ ...source, ...outcome })
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setResult({
          ...source, matches: [], error: bookingFeedback(cause, t, text, text.loadFailed),
        })
      })
    return () => controller.abort()
  }, [query, resources, client, t, text])
  const matches = result?.client === client && result.resources === resources ? result : undefined
  const searching = !!query && matches?.query !== query
  const stale = !!matches && matches.query.filters !== filters
  const vehicle = filters.kind === 'vehicle'
  const errors = windowErrors(filters, t)
  const capacityInvalid = !!filters.minCapacity && (!/^[1-9][0-9]*$/.test(filters.minCapacity) ||
    !Number.isSafeInteger(Number(filters.minCapacity)))

  function edit(change: Partial<SearchFilters>) {
    setFilters({ ...filters, ...change })
    setQuery(undefined)
  }
  function browse(next: typeof kind) {
    setKind(next)
    setResult(undefined)
    setQuery(undefined)
    setAttempted(false)
    if (!line && next !== 'all') edit({ kind: next })
  }
  function validWindow() {
    const latest = windowErrors(filters, t)
    if (!latest.start && !latest.end && !capacityInvalid) return true
    setAttempted(true)
    setExpanded(true)
    const invalid = form.current?.elements.namedItem(latest.start ? 'start' : latest.end ? 'end' : 'minCapacity')
    if (invalid instanceof HTMLElement) {
      if (expanded) invalid.focus()
      else requestAnimationFrame(() => invalid.focus())
    }
    return false
  }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAttempted(true)
    if (!validWindow()) return
    setKind(filters.kind)
    setQuery({ filters, cursors: [] })
  }
  function moveTo(cursors: string[]) {
    if (validWindow()) setQuery({ filters, cursors })
  }
  const memberOptions = signIn && client.identity.kind === 'guest' && (
    <button type="button" className="book-btn secondary" onClick={signIn}>{t.memberOptions}</button>
  )
  function cards(items: Resource[]) {
    return (
      <div className="book-grid">
        {items.map((resource) => {
          return (
            <button
              key={resource.key}
              className="book-resource"
              disabled={stale || searching || resource.temporaryUnavailable}
              onClick={() => {
                if (!matches || validWindow()) open(resource, matches?.query.filters)
              }}
            >
              <ResourceCover client={client} resource={resource} />
              <span className="book-resource-caption">
                <span><strong>{resource.name}</strong>
                  {resource.temporaryUnavailable && <small>{t.unavailable}</small>}
                  <ResourceFacilities resource={resource} t={t} />
                  {resource.approvalMode === 'manual' && <small>{t.reviewRequired}</small>}
                  {!resource.approvalMode && <small>{t.unknown}</small>}
                </span>
                <ChevronRight aria-hidden="true" size={16} />
              </span>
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
            {line || !venues.length ? t.fleetTitle : t.findByTime}
          </button>
        </div>
      )}
      {canSearch && (
        <div id="fleet-filter" hidden={!expanded}>
          <form ref={form} className="book-fleet" onSubmit={search} noValidate>
            {!line && grouped && (
              <label className="book-kind">
                {t.searchKind}
                <select className="book-input" value={filters.kind}
                  onChange={(event) => edit({ kind: event.target.value === 'vehicle' ? 'vehicle' : 'venue' })}>
                  <option value="venue">{t.filterVenues}</option>
                  <option value="vehicle">{t.filterVehicles}</option>
                </select>
              </label>
            )}
            {(['start', 'end'] as const).map((field) => {
              const error = attempted && errors[field]
              return (
                <div key={field}>
                  <BookingTimeField id={'fleet-' + field} name={field} t={t}
                    label={vehicle ? (field === 'start' ? t.pickup : t.dropoff) : text[field]}
                    aria-invalid={!!error} aria-describedby={error ? 'fleet-' + field + '-error' : undefined}
                    value={filters[field]} onChange={value => edit({ [field]: value })} />
                  {error && (
                    <p className="book-field-error" id={'fleet-' + field + '-error'}>
                      {error}
                    </p>
                  )}
                </div>
              )
            })}
            {!line && (
              <>
                <div className="book-capacity">
                  <label>{t.people}
                    <input type="number" inputMode="numeric" min="1" step="1" name="minCapacity"
                      aria-invalid={attempted && capacityInvalid}
                      aria-describedby={attempted && capacityInvalid ? 'capacity-error' : undefined}
                      className="book-input" value={filters.minCapacity}
                      onChange={(event) => edit({ minCapacity: event.target.value })} />
                  </label>
                  {attempted && capacityInvalid && (
                    <p className="book-field-error" id="capacity-error">{t.invalidCapacity}</p>
                  )}
                </div>
                <fieldset className="book-equipment">
                  <legend>{t.equipment}</legend>
                  {equipmentCodes.map((code) => (
                    <label key={code}>
                      <input type="checkbox" checked={filters.equipment.includes(code)}
                        onChange={(event) => edit({
                          equipment: event.target.checked
                            ? [...filters.equipment, code]
                            : filters.equipment.filter((item) => item !== code),
                        })} />
                      {t[code]}
                    </label>
                  ))}
                </fieldset>
              </>
            )}
            <div className="book-actions">
              <small>{t.timezone}</small>
              <button className="book-btn primary" type="submit" disabled={searching}>
                {vehicle ? t.fleetSearch : t.checkAvailability}
              </button>
              <button
                className="book-btn ghost"
                type="button"
                onClick={() => {
                  browse('all')
                  setFilters(defaults())
                }}
              >
                {matches || query ? t.browseAll : t.reset}
              </button>
            </div>
          </form>
        </div>
      )}
      {searching ? (
        <p role="status">{text.loading}</p>
      ) : stale ? (
        <p role="status">{t.searchAgain}</p>
      ) : matches?.error ? (
        <div role="alert">
          {matches.error}{' '}
          <button className="book-btn secondary" onClick={() => moveTo(matches.query.cursors)}>{text.retry}</button>
        </div>
      ) : matches && (
        <div role="status" className="book-results">
          {matches.incomplete && <p>{t.fleetIncomplete}</p>}
          {matches.matches.length ? (
            <h2>{vehicle ? t.fleetMatches : t.venueMatches}</h2>
          ) : !matches.incomplete && (
            <>
              <p>{vehicle ? t.fleetEmpty : t.noAvailability}</p>
              {memberOptions}
            </>
          )}
        </div>
      )}
      {!resources.length && !matches && <div className="book-results"><p>{text.noResources}</p>{memberOptions}</div>}
      {matches ? (
        <>
          {cards(matches.matches)}
          {!stale && !searching && (
            <div className="book-actions book-pages">
              {!!matches.query.cursors.length && (
                <button className="book-btn secondary" onClick={() => moveTo(matches.query.cursors.slice(0, -1))}>
                  {t.previousPage}
                </button>
              )}
              {matches.nextCursor && !matches.query.cursors.includes(matches.nextCursor) && (
                <button className="book-btn secondary" onClick={() => moveTo([...matches.query.cursors, matches.nextCursor!])}>
                  {t.nextPage}
                </button>
              )}
            </div>
          )}
        </>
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
