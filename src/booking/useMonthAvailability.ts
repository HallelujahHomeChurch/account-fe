import { useEffect, useState } from 'react'
import type { BookingClient, Resource, Times } from './transport'
import { matchesError } from './feedback'
import { dayShift, iso, monthDays } from './time'

export function useMonthAvailability(
  client: BookingClient,
  resource: Resource,
  visibleMonth: string,
  revision: number,
  enabled: boolean,
) {
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{
    month: string
    revision: number
    client: BookingClient
    resource: Resource
    suspended: boolean
    slots: Times[] | null
    months: Map<string, Times[]>
  } | null>(null)
  useEffect(() => {
    if (!enabled) return
    const ctl = new AbortController()
    const dates = monthDays(visibleMonth)
    function remember(slots: Times[] | null, suspended = false) {
      if (ctl.signal.aborted) return
      setResult((previous) => {
        const same = previous?.client === client &&
          previous.resource === resource && previous.revision === revision
        const months = new Map(same ? previous.months : [])
        if (slots) {
          months.delete(visibleMonth)
          months.set(visibleMonth, slots)
          // Keep enough months for a 366-day draft without retaining every browsed year.
          const oldest = months.keys().next()
          if (months.size > 14 && !oldest.done) months.delete(oldest.value)
        }
        return { client, resource, month: visibleMonth, revision, slots, months, suspended }
      })
    }
    client
      .availability(
        resource,
        iso(dates[0] + 'T00:00'),
        iso(dayShift(dates[dates.length - 1], 1) + 'T00:00'),
        ctl.signal,
      )
      .then((r) => remember(r.busyIntervals || []))
      .catch((cause) => remember(null, matchesError(cause, 409, 'vehicle_unavailable')))
    return () => ctl.abort()
  }, [client, resource, visibleMonth, retry, revision, enabled])
  const months = result?.client === client && result.resource === resource && result.revision === revision
    ? result.months : undefined
  const slots = months && result?.month === visibleMonth ? result.slots : undefined
  const current = slots === undefined ? null : { slots, error: slots === null, suspended: result?.suspended }
  return { current, months, retry: () => setRetry((value) => value + 1) }
}
