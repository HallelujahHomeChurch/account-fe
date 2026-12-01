import { afterEach, expect, it, vi } from 'vitest'
import {
  bookingOAuthConfig,
  completeBookingSignIn,
  passiveAttempt,
} from './auth'
import { bookingLiffId, lineRoute } from './line-route'
import { bookingDestination } from '../lib/booking-destination'

afterEach(() => sessionStorage.clear())

it.each([
  ['booking', 'account'],
  ['booking-test', 'account-test'],
])(
  'uses the matching central Account authority for %s and exchanges codes at the booking origin',
  (booking, account) => {
    const origin = 'https://' + booking + '.alive.org.tw'
    expect(bookingOAuthConfig(new URL(origin))).toEqual({
      clientId: 'booking-web',
      scope: 'openid profile email',
      authorizeBaseUrl: 'https://' + account + '.alive.org.tw/api/account/v1',
      tokenBaseUrl: '/api/account/v1',
      redirectUri: origin + '/oauth/callback',
    })
    expect(
      bookingDestination('/resources/facility', account + '.alive.org.tw'),
    ).toBe(origin + '/resources/facility')
  },
)
it.each([
  ['/liff/vehicle', 'vehicle'],
  ['/liff/venue/', 'venue'],
  ['/liff/unconfigured', 'invalid'],
  ['/liff', 'invalid'],
  ['/resources/vehicle', null],
])('restricts %s to the declared entry', (path, wanted) => {
  expect(lineRoute(path!)).toBe(wanted)
})
function save(returnTo: string) {
  sessionStorage.setItem(
    'hhc:oauth:booking-web',
    JSON.stringify({
      state: 'test-state',
      createdAt: Date.now(),
      codeVerifier: 'v',
      codeChallenge: 'c',
      returnTo,
    }),
  )
}
it.each([
  ['/resources/van', '/resources/van'],
  ['/reservations', '/reservations'],
  ['//other.example/redirect', '/'],
  ['/liff/vehicle?context=private', '/'],
])(
  'returns an authenticated callback to bounded request %s',
  async (requested, expected) => {
    save(requested)
    const completeSignIn = vi
      .fn()
      .mockResolvedValue({ status: 'authenticated' })
    expect(
      await completeBookingSignIn(
        { completeSignIn },
        'https://booking-test.alive.org.tw/oauth/callback?code=test',
        sessionStorage,
      ),
    ).toBe(expected)
    expect(completeSignIn).toHaveBeenCalledOnce()
  },
)
it('checks transaction state before recovering a passive SSO login requiring interaction', async () => {
  save('/reservations')
  sessionStorage.setItem(passiveAttempt, '1')
  const completeSignIn = vi.fn().mockRejectedValue(new Error('invalid_state'))
  const url =
    'https://booking-test.alive.org.tw/oauth/callback?error=login_required&state='
  await expect(
    completeBookingSignIn({ completeSignIn }, url + 'wrong', sessionStorage),
  ).rejects.toThrow('invalid_state')
  expect(
    await completeBookingSignIn(
      { completeSignIn },
      url + 'test-state',
      sessionStorage,
    ),
  ).toBe('/reservations')
  expect(sessionStorage.getItem('hhc:oauth:booking-web')).toBeNull()
})

it('chooses LIFF IDs per host and profile and closes unconfigured entries', () => {
  const config = {
    VITE_BOOKING_VEHICLE_LIFF_ID: '100-prodVan',
    VITE_BOOKING_VENUE_LIFF_ID: '100-prodRoom',
    VITE_BOOKING_TEST_VEHICLE_LIFF_ID: '200-testVan',
  }
  expect(bookingLiffId('vehicle', 'booking.alive.org.tw', config)).toBe(
    '100-prodVan',
  )
  expect(bookingLiffId('venue', 'booking.alive.org.tw', config)).toBe(
    '100-prodRoom',
  )
  expect(bookingLiffId('vehicle', 'booking-test.alive.org.tw', config)).toBe(
    '200-testVan',
  )
  expect(bookingLiffId('venue', 'booking-test.alive.org.tw', config)).toBe('')
  expect(bookingLiffId('vehicle', 'other.example', config)).toBe('')
  expect(bookingLiffId('invalid', 'booking.alive.org.tw', config)).toBe('')
})

it.each([
  'http://booking.alive.org.tw',
  'https://booking.alive.org.tw:444',
  'https://booking.alive.org.tw.invalid',
  'https://account.alive.org.tw',
  'http://localhost:5173',
])('disables OAuth on unregistered origin %s', async (origin) => {
  expect(bookingOAuthConfig(new URL(origin))).toBeUndefined()
  const completeSignIn = vi.fn()
  await expect(
    completeBookingSignIn(
      { completeSignIn },
      origin + '/oauth/callback?code=x',
      sessionStorage,
    ),
  ).rejects.toThrow('invalid_booking_callback')
  expect(completeSignIn).not.toHaveBeenCalled()
})
it('uses the test tier for development handoff and disables unknown hosts', () => {
  expect(bookingDestination('/resources', '127.0.0.1')).toBe(
    'https://booking-test.alive.org.tw/',
  )
  expect(
    bookingDestination('/resources', 'account.alive.org.tw.invalid'),
  ).toBeNull()
})
