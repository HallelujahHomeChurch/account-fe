export function lineRoute(path: string) {
  if (!/^\/liff(?:\/|$)/.test(path)) return null
  const profile = path.match(/^\/liff\/(vehicle|venue)\/?$/)?.[1]
  return profile === 'vehicle' || profile === 'venue' ? profile : 'invalid'
}

export function bookingLiffId(
  profile: 'vehicle' | 'venue' | 'invalid',
  hostname: string,
  config: Record<string, string | boolean | undefined>,
) {
  if (profile === 'invalid') return ''
  const production = hostname === 'booking.alive.org.tw'
  const test = [
    'booking-test.alive.org.tw',
    '127.0.0.1',
    'localhost',
    '[::1]',
  ].includes(hostname)
  if (!production && !test) return ''
  const ids = production
    ? {
        vehicle: config.VITE_BOOKING_VEHICLE_LIFF_ID,
        venue: config.VITE_BOOKING_VENUE_LIFF_ID,
      }
    : {
        vehicle: config.VITE_BOOKING_TEST_VEHICLE_LIFF_ID,
        venue: config.VITE_BOOKING_TEST_VENUE_LIFF_ID,
      }
  const id = ids[profile]
  return typeof id === 'string' && /^\d+-[A-Za-z0-9]+$/.test(id) ? id : ''
}
