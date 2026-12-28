import { expect, it } from 'vitest'
import { isPassportReading } from './passport-scan'

const complete = {family:'EXAMPLE', given:'MEI LING', number:'TEST123', expiry:'2030-01-01'}

it('requires both name parts, a number and a calendar date before review', () => {
  expect(isPassportReading(complete)).toBe(true)
  for (const key of Object.keys(complete)) expect(isPassportReading({...complete, [key]:undefined})).toBe(false)
})

it.each([
  {number:''}, {number:'123<5'}, {given:' '}, {family:'X\nY'}, {gender:'unknown'},
  {birth:'2031-01-02'}, {expiry:'2031-02-29'}, {issuer:'TWN'}, {nationality:'12'}, {text:'raw'},
])('rejects invalid or unexpected fields %o', fields => {
  expect(isPassportReading({...complete,...fields})).toBe(false)
})
