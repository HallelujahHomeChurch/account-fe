export function bookingOrigin(hostname = window.location.hostname) {
  return hostname === 'account-test.alive.org.tw' ||
    hostname === 'booking-test.alive.org.tw'
    ? 'https://booking-test.alive.org.tw'
    : 'https://booking.alive.org.tw'
}

export function accountOrigin(hostname = window.location.hostname) {
  return hostname === 'booking-test.alive.org.tw'
    ? 'https://account-test.alive.org.tw'
    : 'https://account.alive.org.tw'
}

export function bookingResourceKey(path: string) {
  return /^\/resources\/([A-Za-z0-9_-]{1,128})$/.exec(path)?.[1]
}

// Preserve only public navigation on handoff. No authority travels in the URL.
export function bookingDestination(
  path: string,
  hostname = window.location.hostname,
): string | null {
  const origin = bookingOrigin(hostname)
  if (path === '/resources' || path === '/resources/') return origin + '/'
  if (path === '/resources/reservations') return origin + '/reservations'
  return bookingResourceKey(path) ? origin + path : null
}

export function validBookingPath(path: string) {
  return path === '/' || path === '/reservations' || !!bookingResourceKey(path)
}

export function legalReviewUrl(path: string) {
  const target = new URL('/legal', accountOrigin())
  target.searchParams.set(
    'return_to',
    bookingOrigin() + (validBookingPath(path) ? path : '/'),
  )
  return target.href
}
