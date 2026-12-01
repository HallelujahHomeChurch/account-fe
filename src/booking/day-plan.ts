import type { Times } from './transport'
import { dayShift, iso, taipeiInput } from './time'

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
  const intervals = occupied
    .map((slot) => ({
      start: Math.max(
        first,
        Math.floor(Date.parse(slot.startsAt) / minute) * minute,
      ),
      end: Math.min(
        tomorrow,
        Math.ceil(Date.parse(slot.endsAt) / minute) * minute,
      ),
    }))
    .filter((s) => s.start < s.end)
    .sort((a, b) => a.start - b.start)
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

export function clockRange(day: string, start: number, end: number) {
  const last = taipeiInput(end)
  return (
    taipeiInput(start).slice(11) +
    '–' +
    (last.startsWith(day) ? last.slice(11) : '24:00')
  )
}
