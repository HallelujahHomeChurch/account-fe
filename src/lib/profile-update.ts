import { useLayoutEffect } from 'react'
import { useLocation } from 'react-router-dom'

const idle = 30_000
const interval = 5 * 60_000
const guard = 'hhc_profile_reload_at'
const entry = /^\/assets\/index-[\w-]{8,}\.js$/

// Both profile routes serve the same Vite document. Only compare its entry
// script, never execute fetched HTML or forward the current URL or session.
export function monitorProfileUpdate(current: string, reload: () => void) {
  if (!entry.test(current)) return
  const route = location.href
  let touched = Date.now()
  let next = 0
  let pending: AbortController | undefined
  let stopped = false
  const touch = () => { touched = Date.now() }
  const safe = () => !stopped && document.visibilityState === 'visible' &&
    location.href === route && Date.now() - touched >= idle &&
    !document.querySelector('[role="dialog"],[role="alertdialog"],[role="listbox"],[role="menu"],[aria-busy="true"],[data-update-blocked]') &&
    !document.activeElement?.matches('input,textarea,select,[contenteditable="true"],[role="spinbutton"]')

  async function check() {
    if (pending || Date.now() < next || !safe()) return
    const request = new AbortController()
    pending = request
    next = Date.now() + interval
    const timeout = window.setTimeout(() => request.abort(), 8_000)
    try {
      const last = Number(sessionStorage.getItem(guard))
      if (last && Date.now() - last < 2 * interval) return
      const response = await fetch('/profile', {
        cache: 'no-store', credentials: 'omit', redirect: 'error',
        referrerPolicy: 'no-referrer', signal: request.signal,
      })
      if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) return
      const html = await response.text()
      const target = html.match(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/)?.[1]
      if (!target || !entry.test(target) || target === current || request.signal.aborted) return
      if (!safe()) {
        next = 0
        return
      }
      sessionStorage.setItem(guard, String(Date.now()))
      reload()
    } catch {
      // An unavailable network or disabled session storage must not interrupt editing.
    } finally {
      window.clearTimeout(timeout)
      pending = undefined
    }
  }
  const activity = ['pointerdown', 'keydown', 'input', 'scroll', 'change']
  for (const event of activity) document.addEventListener(event, touch, true)
  document.addEventListener('visibilitychange', check)
  window.addEventListener('pageshow', check)
  window.addEventListener('focus', check)
  const timer = window.setInterval(check, idle)
  return () => {
    stopped = true
    pending?.abort()
    window.clearInterval(timer)
    for (const event of activity) document.removeEventListener(event, touch, true)
    document.removeEventListener('visibilitychange', check)
    window.removeEventListener('pageshow', check)
    window.removeEventListener('focus', check)
  }
}

export function useProfileUpdate(ready: boolean) {
  const {key: route} = useLocation()
  useLayoutEffect(() => {
    if (!ready || !import.meta.env.PROD) return
    const current = document.querySelector('script[type="module"][src]')?.getAttribute('src')
    if (current) return monitorProfileUpdate(current, () => window.location.reload())
  }, [ready, route])
}
