import type { Times } from './transport'
import { dayShift, iso, occupiedBounds, taipeiInput } from './time'

const minute = 60000
export type DaySegment = { start: number; end: number; busy: boolean }

export function dayPlan(
  day: string,
  occupied: Times[],
  now: number,
): DaySegment[] {
  const midnight = Date.parse(iso(day + 'T00:00'))
  const tomorrow = Date.parse(iso(dayShift(day, 1) + 'T00:00'))
  // The form accepts whole minutes, and a reservation must start in the future.
  const first = Math.max(midnight, (Math.floor(now / minute) + 1) * minute)
  if (first >= tomorrow) return []
  const intervals: { start: number; end: number }[] = []
  for (const slot of occupied) {
    const bounds = occupiedBounds(slot)
    if (!bounds) return []
    const start = Math.max(first, Math.floor(bounds.start / minute) * minute)
    const end = Math.min(tomorrow, Math.ceil(bounds.end / minute) * minute)
    if (start < end) intervals.push({ start, end })
  }
  intervals.sort((a, b) => a.start - b.start)
  const segments: DaySegment[] = []
  let cursor = first
  for (const slot of intervals) {
    if (slot.end <= cursor) continue
    if (slot.start > cursor)
      segments.push({ start: cursor, end: slot.start, busy: false })
    const previous = segments.at(-1)
    if (previous?.busy && previous.end >= slot.start) previous.end = slot.end
    else segments.push({ ...slot, busy: true })
    cursor = slot.end
  }
  if (cursor < tomorrow)
    segments.push({ start: cursor, end: tomorrow, busy: false })
  return segments
}

export function suggestedWindow(
  gap: DaySegment,
  preferred: number,
  duration: number,
) {
  const length = Math.min(
    gap.end - gap.start,
    duration > 0 ? duration : 3600000,
  )
  const start = Number.isFinite(preferred)
    ? Math.max(gap.start, Math.min(preferred, gap.end - length))
    : gap.start
  return { start, end: start + length }
}

export type SlotChoice =
  | { field: 'start' | 'end'; at: number }
  | { field: 'window'; start: number; end: number }

export function slotChoice(
  gap: DaySegment,
  start: number,
  end: number,
  field: 'start' | 'end',
  spansDays: boolean,
): SlotChoice | null {
  if (gap.busy) return null
  // Keep occupied display bounds exact; only offer selections on the clock's quarter-hour grid.
  const quarter = 15 * minute
  gap = { ...gap, start: Math.ceil(gap.start / quarter) * quarter, end: Math.floor(gap.end / quarter) * quarter }
  if (gap.start >= gap.end) return null
  start = Math.ceil(start / quarter) * quarter
  end = Math.ceil(end / quarter) * quarter
  if (field === 'end') {
    if (gap.end <= start) return null
    const keepEnd = end > gap.start && end <= gap.end && end > start
    return { field, at: keepEnd ? end : gap.end }
  }
  // A single day's slot can set the start, but cannot bound an overnight booking.
  if (spansDays) {
    return { field, at: start >= gap.start && start < gap.end ? start : gap.start }
  }
  return { field: 'window', ...suggestedWindow(gap, start, end - start) }
}

export function clockOnDay(day: string, instant: number) {
  const local = taipeiInput(instant)
  return local.startsWith(day) ? local.slice(11) : '24:00'
}

export function clockRange(day: string, start: number, end: number) {
  return clockOnDay(day, start) + '–' + clockOnDay(day, end)
}
