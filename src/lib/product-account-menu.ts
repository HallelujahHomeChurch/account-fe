import { resolveAdminAccess, type OperationsAccessSnapshot } from '@hallelujahhomechurch/operations-client'
import type { ProductAccountMenuProps } from '@hallelujahhomechurch/ui'

import type { Locale } from '../i18n/locales'
import { messages } from '../i18n/messages'
import { accountOrigin, adminOrigin, bookingOrigin, churchSiteOrigin } from './booking-destination'

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function hasProductAdminAccess(permissions: readonly string[], snapshot?: OperationsAccessSnapshot, destination?: 'resources') {
  const operations = Array.isArray(snapshot?.responsibilities)
    && snapshot.responsibilities.every(entry =>
      isNonEmptyString(entry?.responsibilityId) && isNonEmptyString(entry.orgUnit?.id),
    )
    && Array.isArray(snapshot.orgRoles)
    && snapshot.orgRoles.every(entry =>
      isNonEmptyString(entry?.role) && isNonEmptyString(entry.assignmentId) && isNonEmptyString(entry.orgUnit?.id),
    )
    ? { status: 'available' as const, snapshot }
    : { status: 'unavailable' as const }
  const access = resolveAdminAccess(permissions, operations)
  return access.status === 'available' && access.destinations.some(item => !destination || item.id === destination)
}

export function subscribeToProductAccessRefresh(refresh: (reason: 'focus' | 'resume') => void) {
  const onFocus = () => refresh('focus')
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) refresh('resume')
  }
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') refresh('resume')
  }
  window.addEventListener('focus', onFocus)
  window.addEventListener('pageshow', onPageShow)
  document.addEventListener('visibilitychange', onVisibilityChange)
  return () => {
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('pageshow', onPageShow)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
}

export function productAccountDestinations(
  site: 'account' | 'booking',
  locale: Locale,
  adminAllowed: boolean,
  hostname = window.location.hostname,
  transferAllowed = false,
): ProductAccountMenuProps['destinations'] | undefined {
  const { nav } = messages[locale]
  const website = churchSiteOrigin(hostname) ??
    (site === 'account' ? configuredWebsiteOrigin(import.meta.env.VITE_PUBLIC_SITE_URL) : undefined)
  const account = accountOrigin(hostname)
  const booking = bookingOrigin(hostname)
  const admin = adminAllowed ? adminOrigin(hostname) : undefined

  if (!website || (!account && site !== 'account')) return
  return {
    website: { label: nav.churchSite, href: website + '/' + locale },
    account: { label: nav.manageAccount, href: (account ?? '') + '/profile' },
    booking: booking ? { label: nav.booking, href: booking + '/' } : undefined,
    secureTransfer: site === 'account' && transferAllowed && churchSiteOrigin(hostname)
      ? { label: nav.secureTransfer, href: website + '/' + locale + '/secure' } : undefined,
    admin: admin ? { label: nav.adminManagement, href: admin + '/' } : undefined,
  }
}

function configuredWebsiteOrigin(value: string | undefined) {
  if (!value) return
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/') {
      return url.origin
    }
  } catch {
    return undefined
  }
}
