import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {holdReleaseRefresh, monitorReleaseRefresh, releaseCheckInterval as interval, releaseRequest} from './release-refresh'

const current = 'release-001'
const newer = 'release-002'
let visible = true
let online = true
let stop: (() => void) | undefined

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  visible = online = true
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible ? 'visible' : 'hidden')
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online)
})

afterEach(() => {
  stop?.()
  stop = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function start(version: string | undefined = newer, blocked?: () => boolean) {
  const read = vi.fn<(signal: AbortSignal) => Promise<string | undefined>>().mockResolvedValue(version)
  const reload = vi.fn()
  stop = monitorReleaseRefresh({current, read, blocked, reload})
  return {read, reload}
}

describe('deployment refresh', () => {
  it('starts checking at three minutes and never reloads an unchanged build', async () => {
    const {read, reload} = start(current)
    await vi.advanceTimersByTimeAsync(interval - 1)
    expect(read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(interval + 1)
    expect(read).toHaveBeenCalledTimes(2)
    expect(reload).not.toHaveBeenCalled()
  })

  it('suspends polling in the background and while offline; resumes when due', async () => {
    const {read, reload} = start()
    visible = false
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(interval * 2)
    expect(read).not.toHaveBeenCalled()
    visible = true
    online = false
    document.dispatchEvent(new Event('visibilitychange'))
    expect(read).not.toHaveBeenCalled()
    online = true
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledTimes(1)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('defers for a transaction and a dirty editor, then reloads without another request', async () => {
    let transaction = true
    const release = holdReleaseRefresh()
    try {
      const {read, reload} = start(newer, () => transaction)
      await vi.advanceTimersByTimeAsync(interval)
      expect(read).toHaveBeenCalledTimes(1)
      expect(reload).not.toHaveBeenCalled()
      transaction = false
      await vi.advanceTimersByTimeAsync(500)
      expect(reload).not.toHaveBeenCalled()
      release()
      await vi.advanceTimersByTimeAsync(500)
      expect(reload).toHaveBeenCalledTimes(1)
      expect(read).toHaveBeenCalledTimes(1)
    } finally { release() }
  })

  it('does not use a stale mismatch once the server has rolled back to the current build', async () => {
    let blocked = true
    const {read, reload} = start(newer, () => blocked)
    read.mockResolvedValueOnce(newer).mockResolvedValue(current)
    await vi.advanceTimersByTimeAsync(interval * 2)
    blocked = false
    await vi.advanceTimersByTimeAsync(500)
    expect(read).toHaveBeenCalledTimes(2)
    expect(reload).not.toHaveBeenCalled()
  })

  it('retries failures without reloading, and attempts each transition only once across documents', async () => {
    const {read, reload} = start()
    read.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce('invalid!')
    await vi.advanceTimersByTimeAsync(interval * 2)
    expect(reload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(interval)
    expect(reload).toHaveBeenCalledOnce()
    stop?.()
    const restored = start()
    await vi.advanceTimersByTimeAsync(interval * 2)
    expect(restored.reload).not.toHaveBeenCalled()
  })

  it('allows the same transition again after the running release is confirmed stable', async () => {
    const first = start()
    await vi.advanceTimersByTimeAsync(interval)
    expect(first.reload).toHaveBeenCalledOnce()
    stop?.()
    const restored = start()
    restored.read.mockResolvedValueOnce(current).mockResolvedValueOnce(newer)
    await vi.advanceTimersByTimeAsync(interval * 2)
    expect(restored.reload).toHaveBeenCalledOnce()
  })

  it('uses an unauthenticated, uncached version request without the current page referrer', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response())
    vi.stubGlobal('fetch', fetch)
    const signal = new AbortController().signal
    await releaseRequest('/version', signal)
    expect(fetch).toHaveBeenCalledWith('/version', {cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal})
  })
})
