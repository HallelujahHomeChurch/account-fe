type Values = Record<string, string>

export const passportNameKeys = ['passportName', 'passportFamilyName', 'passportGivenName']

// Never derive a passport name from a member name or an alias. A single
// legacy part is useful for review but is not a confirmed mononym.
export function passportNameOf(values: Values = {}) {
  return values.passportName?.trim() ? values.passportName :
    [values.passportFamilyName?.trim(), values.passportGivenName?.trim()].filter(Boolean).join(' ')
}

export function needsNameReview(values: Values = {}) {
  return !values.passportName?.trim() && !!values.passportFamilyName?.trim() !== !!values.passportGivenName?.trim()
}

export function validPassportName(name: string) {
  return !!name.trim() && [...name.trim()].length <= 257 &&
    !/[\p{Cc}\p{Cf}\uFFFE\uFFFF]|_x[0-9a-f]{4}_/iu.test(name.replace(/[\u200c\u200d]/gu, ''))
}

// Both manual edits and OCR set all three properties in the draft. Preserve
// an untouched document, including its legacy structure and exact whitespace.
export function passportNamePatch(values: Values, original: Values = {}): Record<string, string | null> {
  if (values.passportName === undefined) return {}
  const name = values.passportName.trim()
  if (name === passportNameOf(original).trim() && !needsNameReview(original)) return {}
  return {
    passportName: name || null,
    passportFamilyName: values.passportFamilyName?.trim() || null,
    passportGivenName: values.passportGivenName?.trim() || null,
  }
}
