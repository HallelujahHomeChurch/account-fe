import { useEffect, useState } from 'react'
import type { BookingClient, Resource, Times } from './transport'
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
    slots: Times[] | null
    error?: boolean
  } | null>(null)
  useEffect(() => {
    if (!enabled) return
    const ctl = new AbortController()
    const dates = monthDays(visibleMonth)
    client
      .availability(
        resource,
        iso(dates[0] + 'T00:00'),
        iso(dayShift(dates[dates.length - 1], 1) + 'T00:00'),
        ctl.signal,
      )
      .then((r) => {
        if (!ctl.signal.aborted)
          setResult({
            month: visibleMonth,
            revision,
            slots: r.busyIntervals || [],
          })
      })
      .catch(() => {
        if (!ctl.signal.aborted)
          setResult({ month: visibleMonth, revision, slots: null, error: true })
      })
    return () => ctl.abort()
  }, [client, resource, visibleMonth, retry, revision, enabled])
  const current =
    result?.month === visibleMonth && result.revision === revision
      ? result
      : null
  return { current, retry: () => setRetry((value) => value + 1) }
}
