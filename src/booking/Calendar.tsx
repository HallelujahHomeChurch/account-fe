import { useEffect, useMemo, useState } from 'react'
import { DateRangeCalendar } from './DateRangeCalendar'
import type { useMonthAvailability } from './useMonthAvailability'
import { dayShift, iso, occupiedBounds } from './time'
import { clockOnDay, clockRange, dayPlan, slotChoice, type SlotChoice } from './day-plan'
import type { BookingClient, Resource, Times } from './transport'
import type { BookingLabels } from './messages'

export function Calendar({
  availability,
  client,
  resource,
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
  client: BookingClient
  resource: Resource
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
  const [now, setNow] = useState(() => client.serverTime())
  useEffect(() => {
    let timer: number
    const update = () => {
      window.clearTimeout(timer)
      const at = client.serverTime()
      setNow(at)
      if (at !== undefined) timer = window.setTimeout(update, 60000 - (at % 60000))
    }
    update()
    window.addEventListener('focus', update)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', update)
    }
  }, [client, current?.slots])
  const occupied = useMemo(() => current?.slots?.map(occupiedBounds) || [], [current?.slots])
  function busyOnDate(date: string) {
    const start = Date.parse(iso(date + 'T00:00'))
    const end = Date.parse(iso(dayShift(date, 1) + 'T00:00'))
    return occupied.some((slot) => !slot || (slot.start < end && slot.end > start))
  }
  const actions = { start: t.useStart, end: t.useEnd, window: t.useSlot }
  const selectedDays =
    spansDays && !anchor ? Math.round((Date.parse(endDay) - Date.parse(startDay)) / 86400000) + 1 : 1
  const showRange = selectedDays > 1 && selectedDays <= 367 && day.slice(0, 7) === visibleMonth
  const [paging, setPaging] = useState({ range: '', index: 0 })
  const rangeKey = [startDay, endDay, dateField].join('/')
  const pages = Math.ceil(selectedDays / 7)
  const page = paging.range === rangeKey ? paging.index : dateField === 'end' ? pages - 1 : 0
  const firstDay = showRange ? dayShift(startDay, page * 7) : day
  const days = Array.from(
    { length: showRange ? Math.min(7, selectedDays - page * 7) : 1 },
    (_, offset) => firstDay && dayShift(firstDay, offset),
  )
  const lastDay = days.at(-1) || ''
  const missing = showRange && days.some((date) => !availability.months?.has(date.slice(0, 7)))
  const [extra, setExtra] = useState<{
    key: string
    client: BookingClient
    resource: Resource
    monthData: Times[]
    slots?: Times[]
  }>()
  const [rangeRetry, setRangeRetry] = useState(0)
  const extraKey = firstDay + '/' + lastDay + '/' + rangeRetry
  useEffect(() => {
    const monthData = current?.slots
    if (!missing || !monthData) return
    const ctl = new AbortController()
    const key = extraKey
    client
      .availability(resource, iso(firstDay + 'T00:00'), iso(dayShift(lastDay, 1) + 'T00:00'), ctl.signal)
      .then((result) => {
        if (!ctl.signal.aborted)
          setExtra({ key, client, resource, monthData, slots: result.busyIntervals })
      })
      .catch(() => {
        if (!ctl.signal.aborted) setExtra({ key, client, resource, monthData })
      })
    return () => ctl.abort()
  }, [missing, current?.slots, client, resource, extraKey, firstDay, lastDay])
  const loadedExtra =
    extra?.key === extraKey &&
    extra.client === client &&
    extra.resource === resource &&
    extra.monthData === current?.slots
      ? extra
      : undefined
  const dateFormat = new Intl.DateTimeFormat(locale, {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    timeZone: 'UTC',
  })
  return (
    <section className="book-calendar" aria-label={t.daily}>
      <DateRangeCalendar
        serverTime={now}
        start={startDay}
        end={endDay}
        month={visibleMonth}
        setMonth={setMonth}
        anchor={anchor}
        setAnchor={setAnchor}
        select={select}
        loaded={!!current?.slots}
        busyOnDate={busyOnDate}
        locale={locale}
        t={t}
      />
      {showRange && (
        <div className="book-range-heading">
          <h3>
            {dateFormat.formatRange(new Date(startDay + 'T00:00Z'), new Date(endDay + 'T00:00Z'))} ·{' '}
            {t.daily}
          </h3>
          {pages > 1 && (
            <div className="book-actions">
              <button
                type="button"
                className="book-btn secondary"
                disabled={page === 0}
                onClick={() => setPaging({ range: rangeKey, index: page - 1 })}
              >
                {t.previousPage}
              </button>
              <button
                type="button"
                className="book-btn secondary"
                disabled={page + 1 >= pages}
                onClick={() => setPaging({ range: rangeKey, index: page + 1 })}
              >
                {t.nextPage}
              </button>
            </div>
          )}
        </div>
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
      ) : !day || (!showRange && day.slice(0, 7) !== visibleMonth) ? (
        <p role="status">{day ? t.browsing + ' ' + day : t.startRequired}</p>
      ) : (
        <>
          {changing && <p>{t.heldTime}</p>}
          {days.map((displayDay) => {
            const slots = availability.months?.get(displayDay.slice(0, 7)) ?? loadedExtra?.slots
            const segments = slots && dayPlan(displayDay, slots, now ?? -Infinity)
            const field = showRange ? (displayDay === endDay ? 'end' : 'start') : dateField
            return (
              <div key={displayDay}>
                <h3 className="book-day-title">{dateFormat.format(new Date(displayDay + 'T00:00Z'))}</h3>
                {expiredDay === displayDay && <p role="status">{t.elapsed}</p>}
                {!segments ? (
                  loadedExtra ? (
                    <div role="alert">
                      {t.timesUnavailable}
                      <button
                        type="button"
                        className="book-btn secondary"
                        onClick={() => setRangeRetry((value) => value + 1)}
                      >
                        {loadFailed}
                      </button>
                    </div>
                  ) : (
                    <p role="status">{loading}</p>
                  )
                ) : (
                  <>
                    {!segments.some((part) => !part.busy) && <p role="status">{t.noFree}</p>}
                    <ul className="book-time-list" aria-label={t.daily}>
                      {segments.map((part) => {
                        const range = clockRange(displayDay, part.start, part.end)
                        const choice = anchor
                          ? null
                          : slotChoice(part, preferredStart, preferredEnd, field, spansDays)
                        const time =
                          choice &&
                          (choice.field === 'window'
                            ? clockRange(displayDay, choice.start, choice.end)
                            : clockOnDay(displayDay, choice.at))
                        return (
                          <li
                            key={part.start}
                            data-busy={part.busy}
                            data-selected={
                              !!choice &&
                              (choice.field === 'window'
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
                                  const instant = client.serverTime()
                                  if (
                                    instant !== undefined &&
                                    (choice.field === 'window' ? choice.start : choice.at) <= instant
                                  ) {
                                    setExpiredDay(displayDay)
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
              </div>
            )
          })}
        </>
      )}
    </section>
  )
}
