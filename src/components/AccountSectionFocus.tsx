import { useEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { whenDestinationReady } from './account-destination'

const destinations: Record<string, readonly string[]> = {
  '/profile': ['avatar', 'nickname', 'language', 'appearance', 'email-notifications'],
  '/security': ['password', 'linked-accounts', 'mfa', 'devices'],
  '/profile/member-details': ['family'],
}

export function AccountSectionFocus() {
  const { key, pathname, hash, state } = useLocation()
  const navigation = useNavigationType()
  const previous = useRef(key)
  useEffect(() => {
    const historyTraversal = navigation === 'POP' && previous.current !== key
    previous.current = key
    if (historyTraversal) return
    const invitation = pathname === '/family' && navigation !== 'POP' && state?.reviewInvitation
    const id = invitation ? 'family' : hash.slice(1)
    if (!invitation && !destinations[pathname]?.includes(id)) return
    return whenDestinationReady(() => document.getElementById(id), target => {
      target.scrollIntoView?.({ block: 'start', behavior: 'instant' })
      target.focus({ preventScroll: true })
    })
  }, [key, pathname, hash, navigation, state])
  return null
}
