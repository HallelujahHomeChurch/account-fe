import { act, cleanup, render } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { monitorProfileUpdate } from './profile-update'

const reload = vi.fn()
const request = vi.fn()
const shell = (name: string) => new Response(`<script type="module" crossorigin src="${name}"></script>`,
  { headers: {'content-type':'text/html; charset=utf-8'} })
const latest = '/assets/index-12345678.js'
const old = '/assets/index-abcdefgh.js'
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

function Profile({dirty=false}: {dirty?:boolean}) {
  useLayoutEffect(() => dirty ? undefined : monitorProfileUpdate(old,reload), [dirty])
  return <input />
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', request.mockImplementation(async () => shell(latest)))
})
afterEach(() => {
  cleanup()
  sessionStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

it('only fetches the anonymous shell and never loops after a reload', async () => {
  render(<Profile />)
  await wait(30_000)
  expect(request).toHaveBeenCalledWith('/profile', expect.objectContaining({cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'}))
  expect(reload).toHaveBeenCalledOnce()
  await wait(300_000)
  expect(reload).toHaveBeenCalledOnce()
})

it.each([old,'https://example.invalid/assets/index-12345678.js','/login'])('ignores unchanged or unexpected entries %s', async src => {
  request.mockResolvedValueOnce(shell(src))
  render(<Profile />)
  await wait(30_000)
  expect(reload).not.toHaveBeenCalled()
})

it('defers during editing, overlays, hidden pages and recent activity',async()=>{
  const visibility=vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden')
  const view=render(<Profile dirty />)
  await wait(60_000)
  view.rerender(<Profile />)
  await wait(60_000)
  visibility.mockReturnValue('visible')
  view.container.setAttribute('role','dialog')
  document.dispatchEvent(new Event('visibilitychange'))
  await wait(30_000)
  view.container.removeAttribute('role')
  document.dispatchEvent(new Event('input'))
  window.dispatchEvent(new Event('focus'))
  expect(request).not.toHaveBeenCalled()
  await wait(30_000)
  expect(reload).toHaveBeenCalledOnce()
})

it('cancels a pending update if a draft or upload starts during the request',async()=>{
  let finish!: (value:Response)=>void
  request.mockReturnValueOnce(new Promise<Response>(resolve=>{finish=resolve}))
  const view=render(<Profile />)
  await wait(30_000)
  view.rerender(<Profile dirty />)
  expect(request.mock.calls[0][1].signal.aborted).toBe(true)
  finish(shell(latest))
  await wait(300_000)
  expect(reload).not.toHaveBeenCalled()
})

it('recovers after a failed check without disturbing the open page',async()=>{
  request.mockRejectedValueOnce(new Error('offline'))
  render(<Profile />)
  await wait(30_000)
  expect(reload).not.toHaveBeenCalled()
  await wait(300_000)
  expect(reload).toHaveBeenCalledOnce()
})
