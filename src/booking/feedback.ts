import { BookingError } from './transport'
import type { BookingLabels } from './messages'
import type { Messages } from '../i18n/messages'

export function matchesError(error: unknown, status: number, code: string) {
  return (
    error instanceof BookingError &&
    error.status === status &&
    error.code === code
  )
}

export function bookingFeedback(
  error: unknown,
  t: BookingLabels,
  text: Messages['resources'],
  fallback: string,
) {
  if (!(error instanceof BookingError)) return fallback
  const message: Record<string, string> = {
    '409:vehicle_unavailable': t.vehicleUnavailable,
    '409:nonmember_limit_reached': t.quota,
    '409:policy_changed': text.policyChanged,
    '409:resource_time_conflict': t.busySlot,
    '409:reservation_start_elapsed': t.elapsed,
    '412:version_mismatch': text.stale,
    '428:verified_review_contact_required': t.verifyEmail,
    '428:booking_email_verification_required': t.expired,
    '428:policy_acceptance_required': t.seeLegal,
    '429:booking_verification_limited': t.rateLimited,
  }
  return (
    message[error.status + ':' + error.code] ||
    (error.status === 403 ? text.noLongerEligible : fallback)
  )
}
