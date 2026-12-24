import {afterEach, expect, it, vi} from 'vitest'
import {readStaticRelease} from './start-release-refresh'

const entry = '<script type="module" crossorigin src="/assets/index-abcd1234.js"></script><div id="root"></div>'
const current = 'release-001'
const next = 'release-002'
const request = () => readStaticRelease(current, new AbortController().signal)
const html = (body: string, status = 200) => new Response(body, {status, headers: {'Content-Type': 'text/html'}})
const shell = (version: string) => html(`<meta name="hhc-app-release" content="${version}">${entry}`)

afterEach(() => { vi.unstubAllGlobals() })

it('checks only the small unauthenticated version path for an unchanged build', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({version: current}))
  vi.stubGlobal('fetch', fetch)
  expect(await request()).toBe(current)
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/version', expect.objectContaining({cache: 'no-store', credentials: 'omit'}))
})

it('only accepts a changed version once the published index matches the probe', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({version: next})).mockResolvedValueOnce(shell(current))
    .mockResolvedValueOnce(Response.json({version: next})).mockResolvedValueOnce(shell(next))
  vi.stubGlobal('fetch', fetch)
  expect(await request()).toBeUndefined()
  expect(await request()).toBe(next)
  expect(fetch.mock.calls.map(call => call[0])).toEqual(['/version', '/index.html', '/version', '/index.html'])
})

it('only accepts unmarked legacy shells when rolling back to a release without a probe', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(html(entry))
    .mockResolvedValueOnce(new Response(null, {status: 404})).mockResolvedValueOnce(html(entry))
    .mockResolvedValueOnce(shell(next)))
  expect(await request()).toBe('abcd1234')
  expect(await request()).toBe('abcd1234')
  expect(await request()).toBeUndefined()
})

it('does not reload on network or invalid publication responses', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(html(entry, 503)).mockResolvedValueOnce(Response.json({version: 'invalid!'})))
  expect(await request()).toBeUndefined()
  expect(await request()).toBeUndefined()
})
