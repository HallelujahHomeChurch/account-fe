import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { whenDestinationReady } from './account-destination'

const accountButton = '.hhc-account-menu__trigger, [data-account-signout]'
const moreButton = '[data-account-more]:not(:disabled)'
const navigationLinks = '.account-sidebar a, .account-mobile-tabs a'

function pageTitle() {
  const main = document.querySelector<HTMLElement>('.account-app main')
  const heading = main?.querySelector('h1')
  if (heading) {
    if (heading.hasAttribute('data-step-loading')) return null
    heading.tabIndex = -1
    return heading
  }
  return main?.querySelector(':scope > [role="alert"]') ? main : null
}

function focusedEntry(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return
  if (target.closest(accountButton) || target.closest('.hhc-account-menu__popover')) {
    return { target, account: true }
  }
  if (target.closest(moreButton) || target.closest('.account-more-popover')) {
    return { target, path: target.closest<HTMLElement>('[data-key]')?.dataset.key }
  }
  const link = target.closest<HTMLAnchorElement>(navigationLinks)
  if (link) return { target, path: link.pathname }
}

export function AccountNavigationFocus({ mobile, morePaths }: { mobile: boolean; morePaths: string[] }) {
  const { pathname, key, hash, state } = useLocation()
  const navigation = useNavigationType()
  const focused = useRef<ReturnType<typeof focusedEntry>>(undefined)
  const layout = useRef(mobile)

  useLayoutEffect(() => {
    const track = (event: FocusEvent) => { focused.current = focusedEntry(event.target) }
    document.addEventListener('focusin', track)
    return () => document.removeEventListener('focusin', track)
  }, [])

  // React may have removed both the focused portal and its trigger in one commit.
  useLayoutEffect(() => {
    const changed = layout.current !== mobile
    layout.current = mobile
    const source = focused.current
    if (!source || source.target.isConnected) return
    focused.current = undefined
    if (document.activeElement !== document.body || document.querySelector('[role="dialog"], [role="alertdialog"]')) return
    const path = source.path
    const link = Array.from(document.querySelectorAll<HTMLAnchorElement>(navigationLinks)).find(item => item.pathname === path)
    const destination = source.account ? document.querySelector<HTMLElement>(accountButton)
      : mobile && path && morePaths.includes(path) ? document.querySelector<HTMLElement>(moreButton)
      : link
    if (changed || !destination) (destination ?? pageTitle())?.focus()
  })

  useEffect(() => {
    if (navigation === 'POP' || hash || !state?.accountFrom || pathname === state.accountFrom) return
    return whenDestinationReady(pageTitle, target => {
      const scroller = layout.current ? document.scrollingElement ?? document.documentElement
        : target.closest('.account-content')
      if (scroller) scroller.scrollTop = 0
      // Correction owns its first transition into the form and later steps.
      if (!target.hasAttribute('data-step-focus')) target.focus({ preventScroll: true })
    })
  }, [key, pathname, hash, state, navigation])
  return null
}
