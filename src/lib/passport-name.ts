type Values = Record<string, string>

export const passportNameKeys = ['passportName', 'passportFamilyName', 'passportGivenName']
export const passportNameDraftKeys = ['passportFamilyName', 'passportGivenName', 'passportNameBlank']

export function validPassportName(name: string) {
  return !!name.trim() && [...name.trim()].length <= 257 &&
    !/[\p{Cc}\p{Cf}\uFFFE\uFFFF]|_x[0-9a-f]{4}_/iu.test(name.replace(/[\u200c\u200d]/gu, ''))
}

// The member API replaces the three name keys atomically. It stores a
// confirmed undivided name only in passportName, not as a lone name part.
export function passportNamePatch(values: Values, original: Values = {}): Record<string, string | null> {
  if (passportNameDraftKeys.every(key => (values[key] ?? '') === (original[key] ?? ''))) return {}
  const family = values.passportFamilyName?.trim() || null
  const given = values.passportGivenName?.trim() || null
  return {
    passportName: family && given ? `${family} ${given}` : family || given,
    passportFamilyName: family,
    passportGivenName: !family && values.passportNameBlank === 'family' ? null : given,
  }
}

export function invalidPassportNamePatch(patch: Record<string, string | null>) {
  const {passportName: name, passportFamilyName: family, passportGivenName: given} = patch
  return (!!name && !validPassportName(name)) ||
    (!!family || !!given) && (!family || !given || [...family].length > 128 ||
      [...given].length > 128 || name !== family + ' ' + given)
}
