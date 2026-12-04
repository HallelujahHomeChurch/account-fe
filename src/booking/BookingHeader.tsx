import { useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { AccountIdentitySession } from '@hallelujahhomechurch/account-client'
import { canAccessAdmin } from '@hallelujahhomechurch/account-client/admin-access'
import { AccountMenu, IconButton, Menu } from '@hallelujahhomechurch/ui'
import { CalendarDays, ClipboardList, UserRound } from 'lucide-react'
import churchLogo from '../../public/assets/brand/logo.png?url'
import type { Locale } from '../i18n/locales'
import { messages } from '../i18n/messages'
import { accountOrigin, adminOrigin, churchSiteOrigin } from '../lib/booking-destination'
import { bookingMessages } from './messages'
import './booking-header.css'

type Destination = 'resources' | 'history'
export interface BookingAccount {
  session: AccountIdentitySession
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
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [failedAvatar, setFailedAvatar] = useState<string>()
  const [logoutFailed, setLogoutFailed] = useState(false)
  const session = account?.session
  const user = session?.user
  const avatarUrl = user?.avatar_url
  const site = churchSiteOrigin()
  const home = site && site + '/' + locale
  const accountSite = accountOrigin()
  const admin = adminOrigin()
  const name = user?.display_name || user?.email.split('@')[0] || ''
  const links = [
    { id: 'booking', label: nav.booking, href: '/' },
    ...(user && accountSite ? [{ id: 'account', label: nav.manageAccount, href: accountSite + '/profile' }] : []),
    ...(admin && session?.permissionAvailability.status === 'available' && canAccessAdmin(session.permissions)
      ? [{ id: 'admin', label: nav.adminManagement, href: admin + '/' }] : []),
  ]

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
      </div>
      <div className="booking-site-account"
        ref={node => { triggerRef.current = node?.querySelector('button') ?? null }}
        onErrorCapture={event => {
          if (event.target instanceof HTMLImageElement && avatarUrl) setFailedAvatar(avatarUrl)
        }}>
        {user && account ? <AccountMenu
          labels={{ menu: nav.accountMenu, greeting: name, signOut: nav.signOut }}
          user={{ name, email: user.email, avatarUrl: avatarUrl === failedAvatar ? null : avatarUrl }}
          links={links}
          onSignOut={() => {
            setLogoutFailed(false)
            void account.signOut().catch(() => setLogoutFailed(true))
          }}
        /> : <Menu focusTriggerRef={triggerRef} label={nav.accountMenu}
          items={[...links, ...(onSignIn ? [{ id: 'login', label: nav.signIn }] : [])]}
          trigger={<IconButton aria-label={nav.accountMenu} variant="ghost" icon={<UserRound size={21} aria-hidden="true" />} />}
          onAction={id => { if (id === 'login') onSignIn?.() }} />}
        <span className="booking-account-caption" aria-hidden="true">{nav.my}</span>
      </div>
    </nav>
  </header>
    {logoutFailed && <p className="book-header-alert" role="alert">{authErrors.signOutFailed}</p>}
  </>
}
