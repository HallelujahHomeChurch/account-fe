import {
  readOAuthTransaction,
  validateOAuthState,
  type BrowserAccountAuthRuntime,
  type BrowserOAuthConfig,
} from '@hallelujahhomechurch/account-client'
import {
  accountOrigin,
  bookingOrigin,
  validBookingPath,
} from '../lib/booking-destination'

const clientId = 'booking-web'
export const passiveAttempt = 'hhc:booking:passive-sso'
export function bookingOAuthConfig(
  current: Location | URL = window.location,
): BrowserOAuthConfig | undefined {
  if (current.origin !== bookingOrigin(current.hostname)) return undefined
  return {
    clientId,
    authorizeBaseUrl: accountOrigin(current.hostname) + '/api/account/v1',
    tokenBaseUrl: '/api/account/v1',
    redirectUri: current.origin + '/oauth/callback',
    scope: 'openid profile email',
  }
}

export async function completeBookingSignIn(
  runtime: Pick<BrowserAccountAuthRuntime, 'completeSignIn'>,
  url: string,
  storage: Storage,
) {
  const storageKey = 'hhc:oauth:' + clientId
  const transaction = readOAuthTransaction({ storage, storageKey })
  const returnTo =
    transaction && validBookingPath(transaction.returnTo)
      ? transaction.returnTo
      : '/'
  const callback = new URL(url)
  if (!bookingOAuthConfig(callback) || callback.pathname !== '/oauth/callback')
    throw new Error('invalid_booking_callback')
  if (
    callback.searchParams.get('error') === 'login_required' &&
    storage.getItem(passiveAttempt) === '1' &&
    validateOAuthState(transaction, callback.searchParams.get('state') || '')
  ) {
    storage.removeItem(storageKey)
    return returnTo
  }
  const result = await runtime.completeSignIn(url)
  if (result.status !== 'authenticated')
    throw new Error('booking_login_incomplete')
  return returnTo
}
