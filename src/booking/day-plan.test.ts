import { expect, it } from 'vitest'
import { dayPlan, suggestedWindow } from './day-plan'
const day = '2033-09-20'
const at = (value: string) => Date.parse(value + '+08:00')
const instant = (time: string) => at(day + 'T' + time)
const busy = (from: string, to: string) => ({
  startsAt: new Date(at(from)).toISOString(),
  endsAt: new Date(at(to)).toISOString(),
})

it('clips to Taipei days, rounds occupied seconds outwards and merges touching or overlapping periods', () => {
  const windows = dayPlan(
    day,
    [
      busy(day + 'T08:30', day + 'T10:00:05'),
      busy('2033-09-19T23:00', day + 'T08:30'),
      busy(day + 'T23:00', '2033-09-21T02:00'),
    ],
    instant('00:00') - 60000,
  )
  expect(windows).toEqual([
    { start: instant('00:00'), end: instant('10:01'), busy: true },
    { start: instant('10:01'), end: instant('23:00'), busy: false },
    { start: instant('23:00'), end: at('2033-09-21T00:00'), busy: true },
  ])
})
it('offers only future minutes and returns no hours for an elapsed day', () => {
  const now = instant('12:12:34')
  expect(dayPlan(day, [], now)[0].start).toBe(instant('12:13'))
  expect(dayPlan('2033-09-19', [], now)).toEqual([])
})
it('fits the proposed duration inside the gap and labels shorter alternatives by their actual end', () => {
  const gap = { start: instant('12:00'), end: instant('14:00'), busy: false }
  expect(suggestedWindow(gap, instant('09:00'), 3600000)).toEqual({
    start: instant('12:00'),
    end: instant('13:00'),
  })
  expect(suggestedWindow(gap, instant('13:45'), 3600000)).toEqual({
    start: instant('13:00'),
    end: instant('14:00'),
  })
  expect(suggestedWindow(gap, NaN, 86400000)).toEqual({
    start: gap.start,
    end: gap.end,
  })
})

it('keeps a minute occupied if a booking extends even 500 microseconds into it', () => {
  const before = instant('00:00') - 60000
  const window = {
    startsAt: '2033-09-20T12:00:00+08:00',
    endsAt: '2033-09-20T06:00:00.000500Z',
  }
  expect(dayPlan(day, [window], before).at(-1)?.start).toBe(instant('14:01'))
  expect(
    dayPlan(
      day,
      [{ ...window, endsAt: '2033-09-20T06:00:00.000000Z' }],
      before,
    ).at(-1)?.start,
  ).toBe(instant('14:00'))
})
