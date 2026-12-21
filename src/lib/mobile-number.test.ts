import { describe, expect, it } from 'vitest'
import { isPossibleMobile, normalizeMobile, splitMobile } from './mobile-number'

describe('member mobile normalization', () => {
 it.each(['0934058627', '934058627', '0934-058-627', '０９３４０５８６２７', '+886 934 058 627'])('normalizes Taiwan input %s', input => {
  expect(normalizeMobile(input, 'TW')).toBe('+886934058627')
 })
 it('uses country rules instead of blindly removing leading zeros', () => {
  expect(normalizeMobile('020 7946 0018', 'GB')).toBe('+442079460018')
  expect(normalizeMobile('02 36618 300', 'IT')).toBe('+390236618300')
  expect(normalizeMobile('202-555-0123', 'US')).toBe('+12025550123')
 })
 it('accepts an explicit international number without duplicating the selected prefix', () => {
  expect(normalizeMobile('+81 90 1234 5678', 'TW')).toBe('+819012345678')
 })
 it('preserves empty and unrecognized existing E.164 values without guessing', () => {
  expect(normalizeMobile('   ', 'TW')).toBeNull()
  expect(normalizeMobile('+999123456789', 'TW')).toBe('+999123456789')
  expect(splitMobile('+999123456789')).toEqual({ region: null, raw: '+999123456789' })
 })
 it('does not silently strip text or phone extensions into a different number', () => {
  expect(normalizeMobile('call 0934058627', 'TW')).not.toBe('+886934058627')
  expect(normalizeMobile('0934058627 ext.123', 'TW')).not.toBe('+886934058627')
 })
 it('splits stored numbers and preserves significant zeros', () => {
  expect(splitMobile('+886934058627')).toEqual({ region: 'TW', raw: '934058627' })
  expect(splitMobile('+390236618300')).toEqual({ region: 'IT', raw: '0236618300' })
  expect(splitMobile(null)).toEqual({ region: null, raw: '' })
  expect(normalizeMobile(splitMobile('+80012345678').raw, splitMobile('+80012345678').region)).toBe('+80012345678')
 })
})

it.each([[null,true],['+886912345678',true],['+819012345678',true],['+88612',false],['+999123456789',false],['+886912345678 ext.12',false]] as const)('checks the length and country code of %s', (number, expected) => {
 expect(isPossibleMobile(number)).toBe(expected)
})

it.each([['CN','13800000000','+8613800000000'],['JP','09012345678','+819012345678'],['MY','0123456789','+60123456789']] as const)(
 'normalizes local numbers for %s', (region, raw, expected) => expect(normalizeMobile(raw,region)).toBe(expected))
it('does not infer Taiwan from an empty draft', () => expect(splitMobile(null).region).toBeNull())
