import { useState } from 'react'
import type { MouseEvent } from 'react'
import type { AccountIdentitySession } from '@hallelujahhomechurch/account-client'
import { Button, IconButton, ProductAccountMenu } from '@hallelujahhomechurch/ui'
import { CalendarDays, ClipboardList, UserRound } from 'lucide-react'
import churchLogo from '../../public/assets/brand/logo.png?url'
import { useMobileLayout } from '../components/useMobileLayout'
import type { Locale } from '../i18n/locales'
import { messages } from '../i18n/messages'
import { adminOrigin, churchSiteOrigin } from '../lib/booking-destination'
import { hasProductAdminAccess, productAccountDestinations } from '../lib/product-account-menu'
import { bookingMessages } from './messages'
import './booking-header.css'

type Destination = 'resources' | 'history'
export interface BookingAccount {
  session: AccountIdentitySession
  scopedAdmin?: boolean
  scopedResources?: boolean
  signOut: () => Promise<void>
}
interface Props {
  locale: Locale
  active: Destination
  navigate: (destination: Destination) => void
  account?: BookingAccount
  onSignIn?: () => void
}

export function BrandMark({ locale }: { locale: Locale }) {
  return <>
    <img src={churchLogo} alt="" width="40" height="40" />
    <span><strong>{messages[locale === 'en' ? 'zh-Hant' : locale].login.brandTitle}</strong>
      <small lang="en">{messages.en.login.brandTitle}</small></span>
  </>
}

export function BookingHeader({ locale, active, navigate, account, onSignIn }: Props) {
  const { nav, login, resources, authErrors } = messages[locale]
  const mobile = useMobileLayout()
  const [failedAvatar, setFailedAvatar] = useState<string>()
  const [logoutFailed, setLogoutFailed] = useState(false)
  const session = account?.session
  const user = session?.user
  const avatarUrl = user?.avatar_url
  const site = churchSiteOrigin()
  const home = site && site + '/' + locale
  const name = user?.display_name || user?.email.split('@')[0] || ''
  const adminAllowed = session?.permissionAvailability.status === 'available'
    && (account?.scopedAdmin === true || hasProductAdminAccess(session.permissions))
  const resourceAdmin = session?.permissionAvailability.status === 'available' && adminOrigin() &&
    (account?.scopedResources || hasProductAdminAccess(session.permissions, undefined, 'resources'))
  const destinations = productAccountDestinations('booking', locale, adminAllowed)

  function signOut() {
    if (!account) return
    setLogoutFailed(false)
    void account.signOut().catch(() => setLogoutFailed(true))
  }

  function follow(event: MouseEvent<HTMLAnchorElement>, destination: Destination) {
    if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    navigate(destination)
  }

  return <><header className="booking-site-header">
    <a className="booking-site-brand" href={home} aria-label={login.brandTitle + ' · ' + nav.churchSite}>
      <BrandMark locale={locale} />
    </a>
    <nav className="booking-site-nav" aria-label={bookingMessages[locale].name}>
      <div className="booking-site-links">
        <a href="/" aria-current={active === 'resources' ? 'page' : undefined} onClick={event => follow(event, 'resources')}>
          <CalendarDays aria-hidden="true" />{resources.chooseResource}
        </a>
        <a href="/reservations" aria-current={active === 'history' ? 'page' : undefined} onClick={event => follow(event, 'history')}>
          <ClipboardList aria-hidden="true" />{resources.myReservations}
        </a>
        {!mobile && resourceAdmin && <a href={adminOrigin() + '/operations/resources'}>{bookingMessages[locale].manageResources}</a>}
      </div>
      {user || onSignIn ? <div className="booking-site-account"
        onErrorCapture={event => {
          if (event.target instanceof HTMLImageElement && avatarUrl) setFailedAvatar(avatarUrl)
        }}>
        {user && destinations ? <>
          <ProductAccountMenu
            labels={{ menu: mobile ? nav.my : nav.accountMenu, greeting: name, signOut: nav.signOut }}
            user={{ name, email: user.email, avatarUrl: avatarUrl === failedAvatar ? null : avatarUrl }}
            destinations={destinations}
            onSignOut={signOut}
          />
          <span className="booking-account-caption" aria-hidden="true">{nav.my}</span>
        </> : user ? <Button variant="ghost" onPress={signOut}>{nav.signOut}</Button> : onSignIn ? <>
          <IconButton aria-label={nav.signIn} variant="ghost" icon={<UserRound size={21} aria-hidden="true" />} onPress={onSignIn} />
          <span className="booking-account-caption" aria-hidden="true">{nav.signIn}</span>
        </> : null}
      </div> : null}
    </nav>
  </header>
    {logoutFailed && <p className="book-header-alert" role="alert">{authErrors.signOutFailed}</p>}
  </>
}
