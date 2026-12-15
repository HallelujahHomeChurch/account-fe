import { useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react'
import type { BookingLabels } from './messages'
import { dayShift, monthDays, taipeiDate } from './time'

interface Props {
  serverTime?: number
  start: string
  end: string
  month: string
  setMonth: (month: string) => void
  anchor: string
  setAnchor: (date: string) => void
  select: (start: string, end: string) => void
  loaded: boolean
  busyOnDate: (date: string) => boolean
  locale: string
  t: BookingLabels
}

export function DateRangeCalendar({
  serverTime,
  start,
  end,
  month,
  setMonth,
  anchor,
  setAnchor,
  select,
  loaded,
  busyOnDate,
  locale,
  t,
}: Props) {
  const [open, setOpen] = useState(() => window.matchMedia?.('(min-width: 768px)').matches ?? false)
  const [hover, setHover] = useState('')
  const [dragStart, setDragStart] = useState('')
  const drag = useRef<{ date: string; pointer: number } | null>(null)
  const skipClick = useRef(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const monthPicker = useRef<HTMLInputElement>(null)
  const nextFocus = useRef('')
  useEffect(() => {
    if (!loaded || !nextFocus.current) return
    if (open && document.activeElement === monthPicker.current) {
      grid.current?.querySelector<HTMLButtonElement>(`[data-date="${nextFocus.current}"]:enabled`)?.focus()
    }
    nextFocus.current = ''
  }, [month, loaded, open])
  const today = serverTime === undefined ? '' : taipeiDate(new Date(serverTime))
  const days = monthDays(month)
  const first = dragStart || anchor || start
  const last = dragStart || anchor ? hover || first : end
  const [lower, upper] = first <= last ? [first, last] : [last, first]
  const weekday = new Date(days[0] + 'T00:00Z').getUTCDay()
  const weekdayFormat = new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' })
  const dateFormat = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
  const summary =
    start && end && end >= start
      ? dateFormat.formatRange(new Date(start + 'T00:00Z'), new Date(end + 'T00:00Z'))
      : t.windowLabel

  // The release may land outside the grid or the browser window.
  useEffect(() => {
    function release() {
      drag.current = null
      setDragStart('')
      setHover('')
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      window.removeEventListener('blur', release)
    }
  }, [])

  function finish(a: string, b: string) {
    setHover('')
    setAnchor('')
    const [from, to] = a <= b ? [a, b] : [b, a]
    select(from, to)
    if (!window.matchMedia?.('(min-width: 768px)').matches) {
      setOpen(false)
      toggle.current?.focus()
    }
  }
  function turnMonth(offset: number) {
    const date = new Date(month + '-01T00:00Z')
    date.setUTCMonth(date.getUTCMonth() + offset)
    setMonth(date.toISOString().slice(0, 7))
  }
  function cancelSelection() {
    nextFocus.current = ''
    setAnchor('')
    setHover('')
    setDragStart('')
    drag.current = null
  }
  return (
    <div
      className="book-range-calendar"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          skipClick.current = true
          cancelSelection()
          toggle.current?.focus()
        }
      }}
    >
      <div className={'book-day-heading' + (open ? ' book-day-heading--month' : '')}>
        {open && (
          <>
            <label className="book-month-picker">
              <span aria-hidden="true">
                {new Intl.DateTimeFormat(locale, {
                  year: 'numeric',
                  month: 'long',
                  timeZone: 'UTC',
                }).format(new Date(month + '-01T00:00Z'))}
              </span>
              <input
                ref={monthPicker}
                className="book-month-input"
                aria-label={t.month}
                type="month"
                value={month}
                min={today.slice(0, 7)}
                onChange={(e) => {
                  const value = e.target.value
                  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= today.slice(0, 7))
                    setMonth(value)
                }}
              />
            </label>
            <div className="book-month-nav">
              {([-1, 1] as const).map((offset) => (
                <button
                  key={offset}
                  type="button"
                  className="book-btn ghost"
                  aria-label={offset < 0 ? t.previousMonth : t.nextMonth}
                  disabled={offset < 0 && month <= today.slice(0, 7)}
                  onClick={() => turnMonth(offset)}
                  onPointerEnter={(e) => {
                    if (drag.current?.pointer === e.pointerId && e.buttons === 1) turnMonth(offset)
                  }}
                >
                  {offset < 0 ? <ChevronLeft /> : <ChevronRight />}
                </button>
              ))}
            </div>
          </>
        )}
        {!open && <h2>{t.daily}</h2>}
        <span>{t.timezone}</span>
        <button
          type="button"
          ref={toggle}
          className={'book-btn ' + (open ? 'ghost' : 'secondary book-range-toggle')}
          aria-label={open ? t.collapse : t.browseMonth}
          aria-expanded={open}
          aria-controls="booking-month"
          onClick={() => {
            cancelSelection()
            setOpen(!open)
          }}
        >
          {open ? (
            <ChevronUp size={16} />
          ) : (
            <>
              <CalendarDays size={16} />
              {summary}
            </>
          )}
        </button>
      </div>
      <div id="booking-month" hidden={!open}>
        <p className="book-range-prompt" role="status">
          {anchor ? t.rangeEndPrompt : t.rangePrompt}
        </p>
        <div
          ref={grid}
          className="book-days"
          role="group"
          aria-label={t.windowLabel}
          aria-busy={!loaded}
          onPointerLeave={() => {
            if (!drag.current) setHover('')
          }}
        >
          {Array.from({ length: 7 }, (_, i) => (
            <span aria-hidden="true" key={i}>
              {weekdayFormat.format(new Date(Date.UTC(2023, 0, i + 1)))}
            </span>
          ))}
          {days.map((date, index) => {
            const busy = busyOnDate(date)
            const disabled = !loaded || date < today
            const selected = !!first && !!last && date >= lower && date <= upper
            return (
              <button
                key={date}
                type="button"
                data-date={date}
                disabled={disabled}
                style={index === 0 ? { gridColumnStart: weekday + 1 } : undefined}
                aria-label={loaded ? date + ' ' + (busy ? t.occupied : t.free) : date}
                aria-pressed={selected}
                data-first={selected && date === lower}
                data-last={selected && date === upper}
                onPointerDown={(e) => {
                  if (disabled) return
                  skipClick.current = false
                  if (e.pointerType === 'mouse' && e.button === 0) {
                    drag.current = { date, pointer: e.pointerId }
                  }
                }}
                onPointerEnter={(e) => {
                  if (disabled) return
                  if (drag.current?.pointer === e.pointerId && e.buttons === 1) {
                    setDragStart(drag.current.date)
                    setHover(date)
                  } else if (anchor && e.pointerType === 'mouse') setHover(date)
                }}
                onPointerUp={(e) => {
                  if (disabled) return
                  const origin = drag.current
                  if (origin?.pointer === e.pointerId && origin.date !== date) {
                    skipClick.current = true
                    finish(origin.date, date)
                  }
                }}
                onClick={(e) => {
                  if (skipClick.current && e.detail !== 0) return
                  if (anchor) finish(anchor, date)
                  else {
                    setAnchor(date)
                    setHover('')
                  }
                }}
                onKeyDown={(e) => {
                  const offsets: Record<string, number> = {
                    ArrowLeft: -1,
                    ArrowRight: 1,
                    ArrowUp: -7,
                    ArrowDown: 7,
                  }
                  if (!(e.key in offsets)) return
                  e.preventDefault()
                  const next = dayShift(date, offsets[e.key])
                  if (next < today) return
                  if (next.slice(0, 7) !== month) {
                    nextFocus.current = next
                    monthPicker.current?.focus()
                    setMonth(next.slice(0, 7))
                    return
                  }
                  grid.current
                    ?.querySelector<HTMLButtonElement>(`[data-date="${next}"]:enabled`)
                    ?.focus()
                }}
                onFocus={() => {
                  if (anchor) setHover(date)
                }}
              >
                <span>
                  {Number(date.slice(-2))}
                  {busy && <i aria-hidden="true" />}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
