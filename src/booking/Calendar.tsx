import { useEffect, useMemo, useRef, useState } from 'react'
import { DatePicker } from '@hallelujahhomechurch/ui'
import type { useMonthAvailability } from './useMonthAvailability'
import { dayShift, iso, occupiedBounds, monthDays, taipeiDate } from './time'
import { clockRange, dayPlan, suggestedWindow } from './day-plan'
import type { BookingLabels } from './messages'

export function Calendar({
  availability,
  locale,
  t,
  loadFailed,
  day,
  visibleMonth,
  setMonth,
  select,
  preferredStart,
  duration,
  onPickWindow,
  changing,
  loading,
}: {
  availability: ReturnType<typeof useMonthAvailability>
  locale: string
  t: BookingLabels
  loadFailed: string
  day: string
  visibleMonth: string
  setMonth: (month: string) => void
  preferredStart: number
  duration: number
  onPickWindow: (start: number, end: number) => void
  changing: boolean
  loading: string
  select: (day: string) => void
}) {
  const { current, retry } = availability
  const [expiredDay, setExpiredDay] = useState('')
  const monthDetails = useRef<HTMLDetailsElement>(null)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    let timer: number
    const update = () => {
      window.clearTimeout(timer)
      const at = Date.now()
      setNow(at)
      timer = window.setTimeout(update, 60000 - (at % 60000))
    }
    update()
    window.addEventListener('focus', update)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', update)
    }
  }, [])
  const days = monthDays(visibleMonth)
  const occupied = useMemo(
    () => current?.slots?.map(occupiedBounds) || [],
    [current?.slots],
  )
  function busyOnDate(date: string) {
    const start = Date.parse(iso(date + 'T00:00'))
    const end = Date.parse(iso(dayShift(date, 1) + 'T00:00'))
    return occupied.some(
      (slot) => !slot || (slot.start < end && slot.end > start),
    )
  }
  const weekday = new Date(days[0] + 'T00:00Z').getUTCDay()
  const segments =
    current?.slots && day && day.slice(0, 7) === visibleMonth
      ? dayPlan(day, current.slots, now)
      : null
  return (
    <section className="book-calendar" aria-label={t.daily}>
      <div className="book-day-heading">
        <h2>{t.daily}</h2>
        <span>{t.timezone}</span>
      </div>
      <DatePicker
        label={t.date}
        value={day}
        minValue={taipeiDate()}
        labels={{
          calendar: t.calendar,
          previous: t.previousMonth,
          next: t.nextMonth,
        }}
        onChange={(date) => {
          if (date && date >= taipeiDate()) select(date)
        }}
      />
      <details
        ref={monthDetails}
        onToggle={(e) => {
          if (!e.currentTarget.open && day) setMonth(day.slice(0, 7))
        }}
      >
        <summary>{t.browseMonth}</summary>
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
            const busy = busyOnDate(date)
            return (
              <button
                key={date}
                type="button"
                disabled={!current?.slots || date < taipeiDate()}
                style={i === 0 ? { gridColumnStart: weekday + 1 } : undefined}
                aria-label={
                  current?.slots
                    ? date + ' ' + (busy ? t.occupied : t.free)
                    : date
                }
                aria-pressed={date === day}
                onClick={() => {
                  select(date)
                  if (monthDetails.current) {
                    monthDetails.current.open = false
                    monthDetails.current.querySelector('summary')?.focus()
                  }
                }}
              >
                {Number(date.slice(-2))}
                {busy && <i aria-hidden="true" />}
              </button>
            )
          })}
        </div>
      </details>
      {current?.error ? (
        <>
          <p role="alert">{t.timesUnavailable}</p>
          <button type="button" className="secondary" onClick={retry}>
            {loadFailed} ↻
          </button>
        </>
      ) : !current ? (
        <p role="status">{loading}</p>
      ) : !segments ? (
        <p role="status">{day ? t.browsing + ' ' + day : t.startRequired}</p>
      ) : (
        <>
          {expiredDay === day && <p role="status">{t.elapsed}</p>}
          {changing && <p>{t.heldTime}</p>}
          {!segments.some((part) => !part.busy) && (
            <p role="status">{t.noFree}</p>
          )}
          <ul className="book-time-list" aria-label={t.daily}>
            {segments.map((part) => {
              const range = clockRange(day, part.start, part.end)
              const suggestion = suggestedWindow(part, preferredStart, duration)
              return (
                <li key={part.start} data-busy={part.busy}>
                  <span>
                    <strong>{range}</strong>
                    <small>{part.busy ? t.busy : t.available}</small>
                  </span>
                  {!part.busy && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        const instant = Date.now()
                        if (suggestion.start <= instant) {
                          setExpiredDay(day)
                          setNow(instant)
                          return
                        }
                        setExpiredDay('')
                        onPickWindow(suggestion.start, suggestion.end)
                      }}
                    >
                      {t.useSlot}{' '}
                      {clockRange(day, suggestion.start, suggestion.end)}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
