import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react'
import { DatePicker } from '@hallelujahhomechurch/ui'
import type { useMonthAvailability } from './useMonthAvailability'
import { dayShift, iso, occupiedBounds, monthDays, taipeiDate } from './time'
import { clockOnDay, clockRange, dayPlan, slotChoice, type SlotChoice } from './day-plan'
import type { BookingLabels } from './messages'

export function Calendar({
  availability,
  locale,
  t,
  loadFailed,
  startDay,
  endDay,
  dateField,
  setDateField,
  visibleMonth,
  setMonth,
  select,
  preferredStart,
  preferredEnd,
  onPickSlot,
  changing,
  loading,
}: {
  availability: ReturnType<typeof useMonthAvailability>
  locale: string
  t: BookingLabels
  loadFailed: string
  startDay: string
  endDay: string
  dateField: 'start' | 'end'
  setDateField: (field: 'start' | 'end') => void
  visibleMonth: string
  setMonth: (month: string) => void
  preferredStart: number
  preferredEnd: number
  onPickSlot: (choice: SlotChoice) => void
  changing: boolean
  loading: string
  select: (day: string) => void
}) {
  const day = dateField === 'end' ? endDay : startDay
  const today = taipeiDate()
  const minDay = dateField === 'end' && startDay > today ? startDay : today
  const spansDays = preferredEnd > preferredStart && startDay !== endDay
  const { current, retry } = availability
  const [expiredDay, setExpiredDay] = useState('')
  const [monthOpen, setMonthOpen] = useState(
    () => window.matchMedia?.('(min-width: 768px)').matches ?? false,
  )
  const monthToggle = useRef<HTMLButtonElement>(null)
  function moveMonth(offset: number) {
    const date = new Date(visibleMonth + '-01T00:00Z')
    date.setUTCMonth(date.getUTCMonth() + offset)
    setMonth(date.toISOString().slice(0, 7))
  }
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
  const occupied = useMemo(() => current?.slots?.map(occupiedBounds) || [], [current?.slots])
  function busyOnDate(date: string) {
    const start = Date.parse(iso(date + 'T00:00'))
    const end = Date.parse(iso(dayShift(date, 1) + 'T00:00'))
    return occupied.some((slot) => !slot || (slot.start < end && slot.end > start))
  }
  const weekday = new Date(days[0] + 'T00:00Z').getUTCDay()
  const segments =
    current?.slots && day && day.slice(0, 7) === visibleMonth
      ? dayPlan(day, current.slots, now)
      : null
  return (
    <section className="book-calendar" aria-label={t.daily}>
      <div className="book-tabs" role="group" aria-label={t.windowLabel}>
        {(['start', 'end'] as const).map(field => (
          <button key={field} type="button" aria-pressed={dateField === field}
            onClick={() => setDateField(field)}>
            {field === 'start' ? t.startDate : t.endDate}
          </button>
        ))}
      </div>
      <div className={'book-day-heading' + (monthOpen ? ' book-day-heading--month' : '')}>
        <h2 className={monthOpen ? 'book-sr-only' : undefined}>{t.daily}</h2>
        {monthOpen && (
          <label className="book-month-picker">
            <span aria-hidden="true">{new Intl.DateTimeFormat(locale, {
              year: 'numeric', month: 'long', timeZone: 'UTC',
            }).format(new Date(visibleMonth + '-01T00:00Z'))}</span>
            <input
              className="book-month-input"
              aria-label={t.month}
              type="month"
              value={visibleMonth}
              min={minDay.slice(0, 7)}
              onChange={(e) => {
                const value = e.target.value
                if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= minDay.slice(0, 7)) setMonth(value)
              }}
            />
          </label>
        )}
        {monthOpen && (
          <div className="book-month-nav">
            <button
              className="book-btn ghost"
              type="button"
              aria-label={t.previousMonth}
              disabled={visibleMonth <= minDay.slice(0, 7)}
              onClick={() => moveMonth(-1)}
            >
              <ChevronLeft />
            </button>
            <button
              className="book-btn ghost"
              type="button"
              aria-label={t.nextMonth}
              onClick={() => moveMonth(1)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
        <span>{t.timezone}</span>
        {!monthOpen && (
          <div className="book-date-picker">
            <DatePicker
              label={dateField === 'end' ? t.endDate : t.date}
              value={day}
              minValue={minDay}
              labels={{
                calendar: t.calendar,
                previous: t.previousMonth,
                next: t.nextMonth,
              }}
              onChange={(date) => {
                if (date && date >= minDay) select(date)
              }}
            />
          </div>
        )}
        <button
          type="button"
          ref={monthToggle}
          className="book-btn ghost"
          aria-label={monthOpen ? t.collapse : t.browseMonth}
          aria-expanded={monthOpen}
          aria-controls="booking-month"
          onClick={() => {
            if (monthOpen && day) setMonth(day.slice(0, 7))
            setMonthOpen(!monthOpen)
          }}
        >
          {monthOpen ? <ChevronUp size={16} /> : t.browseMonth}
        </button>
      </div>
      <div id="booking-month" hidden={!monthOpen}>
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
                disabled={!current?.slots || date < minDay}
                style={i === 0 ? { gridColumnStart: weekday + 1 } : undefined}
                aria-label={current?.slots ? date + ' ' + (busy ? t.occupied : t.free) : date}
                aria-pressed={date === day}
                onClick={() => {
                  select(date)
                  if (!window.matchMedia?.('(min-width: 768px)').matches) {
                    setMonthOpen(false)
                    monthToggle.current?.focus()
                  }
                }}
              >
                {Number(date.slice(-2))}
                {busy && <i aria-hidden="true" />}
              </button>
            )
          })}
        </div>
      </div>
      {monthOpen && day && (
        <h3 className="book-day-title">
          {new Intl.DateTimeFormat(locale, {
            month: 'long',
            day: 'numeric',
            weekday: 'short',
            timeZone: 'UTC',
          }).format(new Date(day + 'T00:00Z'))}
        </h3>
      )}
      {current?.error ? (
        <>
          <p role="alert">{t.timesUnavailable}</p>
          <button type="button" className="book-btn secondary" onClick={retry}>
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
          {!segments.some((part) => !part.busy) && <p role="status">{t.noFree}</p>}
          <ul className="book-time-list" aria-label={t.daily}>
            {segments.map((part) => {
              const range = clockRange(day, part.start, part.end)
              const choice = slotChoice(part, preferredStart, preferredEnd, dateField, spansDays)
              const time = choice && (choice.field === 'window'
                ? clockRange(day, choice.start, choice.end)
                : clockOnDay(day, choice.at))
              return (
                <li
                  key={part.start}
                  data-busy={part.busy}
                  data-selected={
                    !part.busy &&
                    preferredEnd > preferredStart &&
                    preferredStart < part.end && preferredEnd > part.start
                  }
                >
                  <span>
                    <strong>{range}</strong>
                    <small>{part.busy ? t.busy : t.available}</small>
                  </span>
                  {choice && (
                    <button
                      type="button"
                      aria-label={t.useSlot + ' ' + time}
                      className="book-btn secondary"
                      onClick={() => {
                        const instant = Date.now()
                        if ((choice.field === 'window' ? choice.start : choice.at) <= instant) {
                          setExpiredDay(day)
                          setNow(instant)
                          return
                        }
                        setExpiredDay('')
                        onPickSlot(choice)
                      }}
                    >
                      {t.useSlot}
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
