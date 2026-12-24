// Kept in sync across the three frontends so they can release independently.
export const releaseCheckInterval = 3 * 60_000
const attemptsKey = 'hhc:release-refresh:attempts:v1'
const holds = new Set<() => boolean>()

export function holdReleaseRefresh(blocked: () => boolean = () => true) {
  holds.add(blocked)
  return () => { holds.delete(blocked) }
}

export function validRelease(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(value)
}

function busy() {
  if ([...holds].some(blocked => blocked())) return true
  if (document.activeElement?.matches('input:not([type=button]):not([type=submit]), textarea, select, [contenteditable=true], [role=spinbutton]')) return true
  if (document.querySelector('dialog[open], [role=dialog]:not([hidden]), [role=alertdialog]:not([hidden]), [role=listbox]:not([hidden]), [role=menu]:not([hidden]), [aria-busy=true], [data-update-blocked=true]')) return true
  return Array.from(document.querySelectorAll<HTMLMediaElement>('video, audio')).some(media => !media.paused && !media.ended)
}

function recordAttempt(from: string, to: string) {
  try {
    const key = `${from}:${to}`
    const stored: unknown = JSON.parse(sessionStorage.getItem(attemptsKey) ?? '[]')
    if (!Array.isArray(stored) || stored.includes(key)) return false
    sessionStorage.setItem(attemptsKey, JSON.stringify([...stored.slice(-15), key]))
    return true
  } catch {
    // Without a reload-persistent guard we cannot safely auto-reload.
    return false
  }
}

export function releaseRequest(path: string, signal: AbortSignal) {
  return fetch(path, {cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal})
}

export function monitorReleaseRefresh({current, read, blocked = () => false, reload = () => window.location.reload()}: {
  current: string
  read: (signal: AbortSignal) => Promise<string | undefined>
  blocked?: () => boolean
  reload?: () => void
}) {
  if (!validRelease(current)) return () => {}
  let lastValid = Date.now()
  let lastAttempt = -Infinity
  let nextCheck = lastValid + releaseCheckInterval
  let pending: string | undefined
  let ignored: string | undefined
  let timer: number | undefined
  let request: AbortController | undefined
  let stopped = false
  let reloading = false
  const eligible = () => !stopped && !reloading && document.visibilityState === 'visible' && navigator.onLine !== false

  async function check(resuming = false) {
    window.clearTimeout(timer)
    if (!eligible() || request) return
    const now = Date.now()
    if (now >= nextCheck || (resuming && now - lastValid >= releaseCheckInterval && now - lastAttempt >= 5_000)) {
      const active = new AbortController()
      request = active
      lastAttempt = now
      const timeout = window.setTimeout(() => active.abort(), 8_000)
      try {
        const served = await read(active.signal)
        if (!stopped && !active.signal.aborted && validRelease(served)) {
          lastValid = Date.now()
          if (served === current) {
            // The loaded artifact and server agree again. Allow a later rollout
            // of the same pair while retaining the guard across failed reloads.
            try { sessionStorage.removeItem(attemptsKey) } catch { /* storage can be unavailable */ }
            ignored = undefined
          }
          pending = served === current || served === ignored ? undefined : served
        } else pending = undefined
      } catch {
        pending = undefined
      } finally {
        window.clearTimeout(timeout)
        request = undefined
        nextCheck = Date.now() + releaseCheckInterval
      }
    }
    if (!eligible()) return
    if (pending && !blocked() && !busy()) {
      const target = pending
      pending = undefined
      if (recordAttempt(current, target)) {
        reloading = true
        reload()
        return
      }
      ignored = target
    }
    // Check local operation state promptly after a mismatch, without more network traffic.
    const delay = Math.max(0, nextCheck - Date.now())
    timer = window.setTimeout(() => void check(), pending ? Math.min(delay, 500) : delay)
  }

  const resume = () => void check(true)
  document.addEventListener('visibilitychange', resume)
  window.addEventListener('pageshow', resume)
  window.addEventListener('online', resume)
  window.addEventListener('offline', resume)
  void check()
  return () => {
    stopped = true
    request?.abort()
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('pageshow', resume)
    window.removeEventListener('online', resume)
    window.removeEventListener('offline', resume)
  }
}
