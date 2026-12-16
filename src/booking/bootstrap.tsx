import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  createAccountSessionClient,
  createBrowserAccountAuthRuntime,
} from '@hallelujahhomechurch/account-client'
import {
  bookingOAuthConfig,
  completeBookingSignIn,
  passiveAttempt,
} from './auth'
import {
  bookingResourceKey,
  validBookingPath,
} from '../lib/booking-destination'
import { messages } from '../i18n/messages'
import { hasProductAdminAccess, subscribeToProductAccessRefresh } from '../lib/product-account-menu'
import { getInitialLocale } from '../i18n/locales'
import { bookingMessages } from './messages'
import { Portal } from './Portal'
import { bookingLiffId } from './line-route'
import { BookingClient, type Identity } from './transport'

interface LiffSDK {
  init(options: { liffId: string }): Promise<void>
  isInClient?(): boolean
  openWindow?(options: { url: string; external: boolean }): void
  isLoggedIn(): boolean
  login(options: { redirectUri: string }): void
  getIDToken(): string | null
}
declare global {
  interface Window {
    liff?: LiffSDK
  }
}
const locale = getInitialLocale(document.cookie, navigator.languages)
const t = bookingMessages[locale]
let sdkLoad: Promise<LiffSDK> | undefined
function loadSDK() {
  if (window.liff) return Promise.resolve(window.liff)
  if (!sdkLoad)
    sdkLoad = new Promise<LiffSDK>((resolve, reject) => {
      const script = document.createElement('script')
      script.src =
        'https://static.line-scdn.net/liff/edge/versions/2.31.1/sdk.js'
      script.referrerPolicy = 'no-referrer'
      script.onload = () =>
        window.liff
          ? resolve(window.liff)
          : reject(new Error('liff_sdk_unavailable'))
      script.onerror = () => reject(new Error('liff_sdk_unavailable'))
      document.head.append(script)
    })
  return sdkLoad
}
export function LinePortal({
  profile,
}: {
  profile: 'vehicle' | 'venue' | 'invalid'
}) {
  const [client, setClient] = useState<BookingClient | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    async function start() {
      const id = bookingLiffId(profile, location.hostname, {
        VITE_BOOKING_VEHICLE_LIFF_ID: import.meta.env
          .VITE_BOOKING_VEHICLE_LIFF_ID,
        VITE_BOOKING_VENUE_LIFF_ID: import.meta.env.VITE_BOOKING_VENUE_LIFF_ID,
        VITE_BOOKING_TEST_VEHICLE_LIFF_ID: import.meta.env
          .VITE_BOOKING_TEST_VEHICLE_LIFF_ID,
        VITE_BOOKING_TEST_VENUE_LIFF_ID: import.meta.env
          .VITE_BOOKING_TEST_VENUE_LIFF_ID,
      })
      if (!id || profile === 'invalid') throw Error('invalid_liff_id')
      // A bare endpoint has no booking link. Let LIFF resolve its own initial
      // redirect before inspecting the final context or requesting login.
      if (!location.search) throw Error('invalid_liff_context')
      const liff = await loadSDK()
      await liff.init({ liffId: id })
      if (!alive) return
      const contexts = new URL(location.href).searchParams.getAll('context')
      const context = contexts[0] || ''
      if (contexts.length !== 1 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(context))
        throw Error('invalid_liff_context')
      if (!liff.isLoggedIn()) {
        liff.login({ redirectUri: location.href })
        return
      }
      if (!liff.getIDToken()) throw Error('invalid_liff_context')
      setClient(
        new BookingClient({
          kind: 'liff',
          profile,
          context,
          token: () => liff.getIDToken(),
          openBinding: liff.isInClient?.() && liff.openWindow
            ? (url) => liff.openWindow!({ url, external: true })
            : undefined,
        }),
      )
    }
    start().catch(() => {
      if (alive) setFailed(true)
    })
    return () => {
      alive = false
    }
  }, [profile])
  return client ? (
    <Portal client={client} locale={locale}
      initialCalendar={profile === 'vehicle'}
      initialHistory={new URL(location.href).searchParams.get('view') === 'history'} />
  ) : (
    <main>
      <h1>{t.name}</h1>
      <p role={failed ? 'alert' : 'status'}>{failed ? t.lineFailed : '…'}</p>
    </main>
  )
}
export function WebsitePortal() {
  const oauth = useMemo(() => bookingOAuthConfig(), [])
  const runtime = useMemo(
    () =>
      createBrowserAccountAuthRuntime({
        client: createAccountSessionClient({ baseUrl: '/api/account/v1' }),
        oauth,
      }),
    [oauth],
  )
  const state = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot)
  const callback = location.pathname === '/oauth/callback'
  const [callbackFailed, setCallbackFailed] = useState(false)
  useEffect(() => {
    if (!callback) {
      void runtime.start()
      return () => runtime.dispose()
    }
    const url = window.location.href
    // Keep the authorization code out of browser history, even when exchange fails.
    window.history.replaceState(null, '', '/oauth/callback')
    let active = true
    void completeBookingSignIn(runtime, url, sessionStorage)
      .then((path) => {
        if (active) window.location.replace(path)
      })
      .catch(() => {
        if (active) setCallbackFailed(true)
      })
    return () => {
      active = false
      runtime.dispose()
    }
  }, [runtime, callback])
  const beginSignIn = useCallback(
    (prompt?: 'none') => {
      const path = location.pathname
      return runtime.beginSignIn(validBookingPath(path) ? path : '/', {
        prompt,
      })
    },
    [runtime],
  )
  useEffect(() => {
    if (callback || !oauth) return
    if (state.status === 'authenticated')
      sessionStorage.removeItem(passiveAttempt)
    if (
      state.status === 'anonymous' &&
      document.cookie.split(';').some((s) => s.trim() === 'hhc_sso_hint=1') &&
      sessionStorage.getItem(passiveAttempt) !== '1'
    ) {
      sessionStorage.setItem(passiveAttempt, '1')
      void beginSignIn('none').catch(() => {})
    }
  }, [beginSignIn, callback, oauth, state.status])
  const subject =
    state.status === 'authenticated' ? state.session.user.id : undefined
  const email =
    state.status === 'authenticated' ? state.session.user.email : undefined
  const [verified, setVerified] = useState<{
    id: string
    email: string
  } | null>(null)
  const reload = useCallback(() => {
    void runtime.revalidate()
  }, [runtime])
  useEffect(() => {
    if (!subject) return
    let current: AbortController | undefined
    async function load(ctl: AbortController) {
      const token = await runtime.getAccessToken()
      if (!token || ctl.signal.aborted) return
      const r = await fetch('/api/account/v1/me', {
        headers: { Authorization: 'Bearer ' + token },
        signal: ctl.signal,
        cache: 'no-store',
        redirect: 'error',
      })
      if (!r.ok) {
        if (!ctl.signal.aborted) setVerified(null)
        return
      }
      const user = await r.json()
      if (!ctl.signal.aborted)
        setVerified(
          user.id === subject && user.is_email_verified === true
            ? { id: subject!, email: user.email }
            : null,
        )
    }
    const recheck = () => {
      current?.abort()
      const ctl = new AbortController()
      current = ctl
      void load(ctl).catch(() => {
        if (!ctl.signal.aborted) setVerified(null)
      })
    }
    recheck()
    window.addEventListener('focus', recheck)
    return () => {
      current?.abort()
      window.removeEventListener('focus', recheck)
    }
  }, [subject, runtime, email])
  const [operationsAdmin, setOperationsAdmin] = useState<{ subject: string; allowed: boolean; resources: boolean } | null>(null)
  useEffect(() => {
    setOperationsAdmin(null)
    if (callback || !subject) return
    const memberClient = new BookingClient({ kind: 'member', subject, runtime })
    let current: AbortController | undefined
    const check = () => {
      current?.abort()
      const controller = new AbortController()
      current = controller
      setOperationsAdmin(null)
      void memberClient.getMyAccess(controller.signal)
        .then(access => {
          if (!controller.signal.aborted) setOperationsAdmin({ subject, allowed: hasProductAdminAccess([], access), resources: hasProductAdminAccess([], access, 'resources') })
        })
        .catch(() => {
          if (!controller.signal.aborted) setOperationsAdmin(null)
        })
    }
    check()
    const unsubscribe = subscribeToProductAccessRefresh(check)
    return () => {
      current?.abort()
      unsubscribe()
    }
  }, [callback, runtime, subject])
  const verifiedEmail =
    subject && verified?.id === subject && verified.email === email
      ? verified.email
      : undefined
  const client = useMemo(() => {
    const identity: Identity = subject
      ? { kind: 'member', subject, verifiedEmail, runtime }
      : { kind: 'guest' }
    return new BookingClient(identity)
  }, [subject, verifiedEmail, runtime])
  if (callback)
    return (
      <main>
        <h1>{t.name}</h1>
        {callbackFailed ? (
          <>
            <p role="alert">{messages[locale].login.oauthCancelled}</p>
            <a href="/">{messages[locale].resources.chooseResource}</a>
          </>
        ) : (
          <p role="status">…</p>
        )}
      </main>
    )
  if (state.status === 'checking')
    return (
      <main aria-busy="true">
        <h1>{t.name}</h1>
      </main>
    )
  if (state.status === 'unavailable')
    return (
      <main>
        <h1>{t.name}</h1>
        <button onClick={reload}>{messages[locale].resources.retry}</button>
      </main>
    )
  return (
    <Portal
      key={subject || 'guest'}
      account={state.status === 'authenticated' ? {
        session: state.session,
        scopedAdmin: operationsAdmin?.subject === subject && operationsAdmin?.allowed === true,
        scopedResources: operationsAdmin?.subject === subject && operationsAdmin?.resources === true,
        signOut: runtime.signOut,
      } : undefined}
      client={client}
      locale={locale}
      onSignIn={oauth ? () => beginSignIn() : undefined}
      initialHistory={location.pathname === '/reservations'}
      initialResource={bookingResourceKey(location.pathname)}
    />
  )
}
