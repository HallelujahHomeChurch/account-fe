import { useEffect, useState } from 'react'
import type { BookingClient, Resource, Times } from './transport'
import { dayShift, describe, iso, monthDays, taipeiDate } from './time'
import type { BookingLabels } from './messages'

export function Calendar({
  client,
  resource,
  locale,
  t,
  loadFailed,
  day,
  visibleMonth,
  setMonth,
  select,
}: {
  client: BookingClient
  resource: Resource
  locale: string
  t: BookingLabels
  loadFailed: string
  day: string
  visibleMonth: string
  setMonth: (month: string) => void
  select: (day: string) => void
}) {
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{
    month: string
    slots: Times[] | null
    error?: boolean
  } | null>(null)
  const days = monthDays(visibleMonth)
  useEffect(() => {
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
          setResult({ month: visibleMonth, slots: r.busyIntervals || [] })
      })
      .catch(() => {
        if (!ctl.signal.aborted)
          setResult({ month: visibleMonth, slots: null, error: true })
      })
    return () => ctl.abort()
  }, [client, resource, visibleMonth, retry])
  const current = result?.month === visibleMonth ? result : null
  const onDate = (date: string) =>
    current?.slots?.filter(
      (s) =>
        Date.parse(s.startsAt) <
          Date.parse(iso(dayShift(date, 1) + 'T00:00')) &&
        Date.parse(s.endsAt) > Date.parse(iso(date + 'T00:00')),
    ) || []
  const weekday = new Date(days[0] + 'T00:00Z').getUTCDay()
  return (
    <section className="book-calendar" aria-label={t.calendar}>
      <h2>{t.calendar}</h2>
      <label>
        {t.month}
        <input
          type="month"
          value={visibleMonth}
          min={taipeiDate().slice(0, 7)}
          onChange={(e) => {
            if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)) {
              setMonth(e.target.value)
            }
          }}
        />
      </label>
      {current?.error ? (
        <button className="secondary" onClick={() => setRetry((x) => x + 1)}>
          {loadFailed} ↻
        </button>
      ) : (
        <div className="book-days" aria-busy={!current}>
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i} aria-hidden="true">
              {new Intl.DateTimeFormat(locale, {
                weekday: 'narrow',
                timeZone: 'UTC',
              }).format(new Date(Date.UTC(2023, 0, i + 1)))}
            </span>
          ))}
          {days.map((date, i) => {
            const busy = onDate(date).length > 0
            return (
              <button
                key={date}
                type="button"
                disabled={!current?.slots || date < taipeiDate()}
                style={i === 0 ? { gridColumnStart: weekday + 1 } : undefined}
                aria-label={date + ' ' + (busy ? t.occupied : t.free)}
                aria-pressed={date === day}
                onClick={() => select(date)}
              >
                {Number(date.slice(-2))}
                {busy && <i aria-hidden="true" />}
              </button>
            )
          })}
        </div>
      )}
      {current?.slots && day && !day.startsWith(visibleMonth) && (
        <p className="book-day-summary" role="status">
          {t.browsing} {day}
        </p>
      )}
      {current?.slots && day.startsWith(visibleMonth) && (
        <div className="book-day-summary" aria-live="polite">
          <strong>{day}</strong>
          {onDate(day).length ? (
            <ul>
              {onDate(day).map((s) => (
                <li key={s.startsAt + s.endsAt}>
                  {describe(s.startsAt, s.endsAt, locale)}
                </li>
              ))}
            </ul>
          ) : (
            <span>{t.free}</span>
          )}
        </div>
      )}
    </section>
  )
}
