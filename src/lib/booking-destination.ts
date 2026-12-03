function tierSuffix(hostname: string) {
  if (
    hostname === 'booking.alive.org.tw' ||
    hostname === 'account.alive.org.tw'
  )
    return ''
  if (
    [
      'booking-test.alive.org.tw',
      'account-test.alive.org.tw',
      'localhost',
      '127.0.0.1',
      '[::1]',
    ].includes(hostname)
  )
    return '-test'
  return null
}

export function bookingOrigin(hostname = window.location.hostname) {
  const suffix = tierSuffix(hostname)
  return suffix === null
    ? undefined
    : 'https://booking' + suffix + '.alive.org.tw'
}

export function accountOrigin(hostname = window.location.hostname) {
  const suffix = tierSuffix(hostname)
  return suffix === null
    ? undefined
    : 'https://account' + suffix + '.alive.org.tw'
}

export function adminOrigin(hostname = window.location.hostname) {
  const suffix = tierSuffix(hostname)
  return suffix === null ? undefined : 'https://admin' + suffix + '.alive.org.tw'
}

export function churchSiteOrigin(hostname = window.location.hostname) {
  const suffix = tierSuffix(hostname)
  return suffix === null ? undefined : 'https://www' + suffix + '.alive.org.tw'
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
  if (!origin) return null
  if (path === '/resources' || path === '/resources/') return origin + '/'
  if (path === '/resources/reservations') return origin + '/reservations'
  return bookingResourceKey(path) ? origin + path : null
}

export function validBookingPath(path: string) {
  return path === '/' || path === '/reservations' || !!bookingResourceKey(path)
}

export function legalReviewUrl(path: string) {
  const origin = accountOrigin()
  if (!origin) return undefined
  const target = new URL('/legal', origin)
  target.searchParams.set(
    'return_to',
    bookingOrigin() + (validBookingPath(path) ? path : '/'),
  )
  return target.href
}
