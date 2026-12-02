import { useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { AccountSessionUser } from '@hallelujahhomechurch/account-client'
import { Avatar, IconButton, Menu } from '@hallelujahhomechurch/ui'
import { CalendarDays, ClipboardList, UserRound } from 'lucide-react'
import churchLogo from '../../public/assets/brand/logo.png?url'
import type { Locale } from '../i18n/locales'
import { messages } from '../i18n/messages'
import { accountOrigin, churchSiteOrigin } from '../lib/booking-destination'
import { bookingMessages } from './messages'
import './booking-header.css'

type Destination = 'resources' | 'history'
interface Props {
  locale: Locale
  active: Destination
  navigate: (destination: Destination) => void
  user?: AccountSessionUser
  onSignIn?: () => void
}

export function BookingHeader({ locale, active, navigate, user, onSignIn }: Props) {
  const { nav, login, resources, profile } = messages[locale]
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [failedAvatar, setFailedAvatar] = useState<string>()
  const avatarUrl = user?.avatar_url
  const site = churchSiteOrigin()
  const home = site && site + '/' + locale
  const account = accountOrigin()
  const name = user?.display_name || user?.email || ''
  const items = [
    ...(home ? [{ id: 'home', label: nav.churchSite, href: home }] : []),
    ...(user && account ? [{ id: 'account', label: profile.personalDetails, href: account + '/profile' }] : []),
    ...(!user && onSignIn ? [{ id: 'login', label: nav.signIn }] : []),
  ]

  function follow(event: MouseEvent<HTMLAnchorElement>, destination: Destination) {
    if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    navigate(destination)
  }

  return <header className="booking-site-header">
    <a className="booking-site-brand" href={home} aria-label={login.brandTitle + ' · ' + nav.churchSite}>
      <img src={churchLogo} alt="" width="40" height="40" />
      <span><strong>{login.brandTitle}</strong>{locale !== 'en' && <small lang="en">{messages.en.login.brandTitle}</small>}</span>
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
        <Menu focusTriggerRef={triggerRef} label={nav.accountMenu} items={items}
          header={user && <span className="hhc-account-menu__identity-text">{name}</span>}
          trigger={<IconButton aria-label={nav.accountMenu} variant="ghost" icon={user ? <Avatar name={name} src={avatarUrl === failedAvatar ? null : avatarUrl} /> : <UserRound size={21} aria-hidden="true" />} />}
          onAction={id => { if (id === 'login') onSignIn?.() }} />
        <span className="booking-account-caption" aria-hidden="true">{nav.my}</span>
      </div>
    </nav>
  </header>
}
