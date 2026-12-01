import type { BookingLabels } from './messages'
import type { Times } from './transport'

// The product calendar is explicitly displayed in Taipei civil time, independent of device timezone.
const taipei = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
export const taipeiDate = (at = new Date()) => taipei.format(at)
export function dayShift(day: string, days: number) {
  const date = new Date(day + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
export function monthDays(month: string) {
  const [year, index] = month.split('-').map(Number)
  const length = new Date(Date.UTC(year, index, 0)).getUTCDate()
  return Array.from(
    { length },
    (_, i) => month + '-' + String(i + 1).padStart(2, '0'),
  )
}
export const iso = (local: string) =>
  new Date(local + ':00+08:00').toISOString()
export function describe(from: string, to: string, locale: string) {
  const fmt = new Intl.DateTimeFormat(locale, {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  return fmt.formatRange(new Date(from), new Date(to))
}

/** datetime-local uses civil time, even when the device is outside Taipei. */
export function taipeiInput(instant: number) {
  return new Date(instant + 8 * 3600000).toISOString().slice(0, 16)
}
export function initialWindow(existing?: { startsAt: string; endsAt: string }) {
  const hour = 3600000
  const next = (Math.floor(Date.now() / hour) + 1) * hour
  return existing
    ? {
        start: taipeiInput(Date.parse(existing.startsAt)),
        end: taipeiInput(Date.parse(existing.endsAt)),
      }
    : { start: taipeiInput(next), end: taipeiInput(next + hour) }
}

export type LocalWindow = ReturnType<typeof initialWindow>

export function windowErrors({ start, end }: LocalWindow, t: BookingLabels) {
  const from = Date.parse(start + ':00+08:00')
  const to = Date.parse(end + ':00+08:00')
  return {
    start: !Number.isFinite(from)
      ? t.startRequired
      : from <= Date.now()
        ? t.elapsed
        : '',
    end: !Number.isFinite(to)
      ? t.endRequired
      : to <= from
        ? t.endOrder
        : to - from > 366 * 86400000
          ? t.windowLimit
          : '',
  }
}

export function overlaps(slot: Times, from: number, to: number) {
  return Date.parse(slot.startsAt) < to && Date.parse(slot.endsAt) > from
}
