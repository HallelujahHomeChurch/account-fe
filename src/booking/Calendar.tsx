import { useEffect, useMemo, useState } from 'react'
import { DateRangeCalendar } from './DateRangeCalendar'
import type { useMonthAvailability } from './useMonthAvailability'
import { dayShift, iso, occupiedBounds } from './time'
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
  anchor,
  setAnchor,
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
  anchor: string
  setAnchor: (day: string) => void
  visibleMonth: string
  setMonth: (month: string) => void
  preferredStart: number
  preferredEnd: number
  onPickSlot: (choice: SlotChoice) => void
  changing: boolean
  loading: string
  select: (start: string, end: string) => void
}) {
  const day = anchor || (dateField === 'end' ? endDay : startDay)
  const spansDays = preferredEnd > preferredStart && startDay !== endDay
  const { current, retry } = availability
  const [expiredDay, setExpiredDay] = useState('')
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
  const occupied = useMemo(() => current?.slots?.map(occupiedBounds) || [], [current?.slots])
  function busyOnDate(date: string) {
    const start = Date.parse(iso(date + 'T00:00'))
    const end = Date.parse(iso(dayShift(date, 1) + 'T00:00'))
    return occupied.some((slot) => !slot || (slot.start < end && slot.end > start))
  }
  const actions = { start: t.useStart, end: t.useEnd, window: t.useSlot }
  const segments =
    current?.slots && day && day.slice(0, 7) === visibleMonth
      ? dayPlan(day, current.slots, now)
      : null
  return (
    <section className="book-calendar" aria-label={t.daily}>
      <DateRangeCalendar start={startDay} end={endDay} month={visibleMonth} setMonth={setMonth}
        anchor={anchor} setAnchor={setAnchor} select={select} loaded={!!current?.slots}
        busyOnDate={busyOnDate} locale={locale} t={t} />
      {day && (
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
              const choice = anchor ? null : slotChoice(part, preferredStart, preferredEnd, dateField, spansDays)
              const time = choice && (choice.field === 'window'
                ? clockRange(day, choice.start, choice.end)
                : clockOnDay(day, choice.at))
              return (
                <li
                  key={part.start}
                  data-busy={part.busy}
                  data-selected={
                    !!choice && (choice.field === 'window'
                      ? choice.start === preferredStart && choice.end === preferredEnd
                      : choice.at === (choice.field === 'end' ? preferredEnd : preferredStart))
                  }
                >
                  <span>
                    <strong>{range}</strong>
                    <small>{part.busy ? t.busy : t.available}</small>
                  </span>
                  {choice && (
                    <button
                      type="button"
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
                      {actions[choice.field]} {time}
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
