import { validBirthday, validDate } from './member-quality'

export type PassportReading = {
  family: string
  given: string
  number: string
  expiry: string
  issuer?: string
  nationality?: string
  birth?: string
  gender?: 'male' | 'female'
}
export type PassportLighting = 'glare' | 'shadow'

function name(value: unknown) {
  return typeof value === 'string' && value.length <= 128 && /^[A-Z]+(?: [A-Z]+)*$/.test(value)
}

function country(value: unknown) {
  return value === undefined || (typeof value === 'string' && /^[A-Z]{2}$/.test(value))
}

// Account requires both name parts. No raw text or extra fields may enter review.
export function isPassportReading(value: unknown): value is PassportReading {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const r = value as Record<string, unknown>
  return Object.keys(r).every(key => ['family','given','number','expiry','issuer','nationality','birth','gender'].includes(key)) &&
    name(r.family) && name(r.given) &&
    typeof r.number === 'string' && /^[A-Z0-9]{1,9}$/.test(r.number) &&
    typeof r.expiry === 'string' && validDate(r.expiry) &&
    (r.birth === undefined || (typeof r.birth === 'string' && validBirthday(r.birth) && r.birth <= r.expiry)) &&
    country(r.issuer) && country(r.nationality) &&
    (r.gender === undefined || r.gender === 'male' || r.gender === 'female')
}
