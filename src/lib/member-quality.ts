// Applies to edited fields only. Stored legacy values still round-trip.
export function validTaiwanID(value: string) {
  if (!/^[A-Z][12]\d{8}$/.test(value)) return false
  const code = 'ABCDEFGHJKLMNPQRSTUVXYWZIO'.indexOf(value[0]) + 10
  let sum = Math.floor(code / 10) + 9 * (code % 10) + Number(value[9])
  for (let i = 1; i <= 8; i++) sum += Number(value[i]) * (9 - i)
  return sum % 10 === 0
}

export function validDate(value: string) {
  const date = new Date(value)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && date.getUTCFullYear() > 0 &&
    date.toISOString().slice(0, 10) === value
}

export function validBirthday(value: string, now = new Date()) {
  return validDate(value) && value <= now.toISOString().slice(0, 10)
}

export function validMemberName(value: string) {
  return [...value].length <= 128 && !/[\p{Cc}\p{Cf}]/u.test(value.replace(/[\u200c\u200d]/gu, ''))
}

export function validDependentFullName(value: string) {
  const trimmed = value.trim()
  return !!trimmed && [...trimmed].length <= 200 && !/[\p{Cc}\p{Cf}]/u.test(value.replace(/[\u200c\u200d]/gu, ''))
}
