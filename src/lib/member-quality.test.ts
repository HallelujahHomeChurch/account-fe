import { expect, it } from 'vitest'
import { validBirthday, validMemberName, validTaiwanID } from './member-quality'

it('keeps Unicode names and joiners but rejects invisible separators', () => {
  for (const name of ['王', "O’Connor", 'نور', '太郎', 'علی‌رضا', 'क्‍ष']) expect(validMemberName(name)).toBe(true)
  expect(validMemberName('A\u200bB')).toBe(false)
})
it('checks calendar dates and the optional Taiwan ID checksum', () => {
  const now = new Date('2024-02-29T20:00:00Z')
  expect(validBirthday('2024-02-29', now)).toBe(true)
  expect(validBirthday('2024-03-01', now)).toBe(false)
  expect(validBirthday('2023-02-29', now)).toBe(false)
  expect(validTaiwanID('A123456789')).toBe(true)
  expect(validTaiwanID('A123456788')).toBe(false)
})
