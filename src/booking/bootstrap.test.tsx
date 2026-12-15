import type { AccountIdentitySession, BrowserAccountAuthRuntime } from '@hallelujahhomechurch/account-client'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { WebsitePortal } from './bootstrap'

const { runtime } = vi.hoisted(() => ({ runtime: vi.fn() }))
vi.mock('@hallelujahhomechurch/account-client', async importOriginal => ({
  ...await importOriginal<typeof import('@hallelujahhomechurch/account-client')>(),
  createBrowserAccountAuthRuntime: runtime,
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('drops stale scoped authority on a Booking account change and keeps global authority on lookup failure', async () => {
  type Snapshot = ReturnType<BrowserAccountAuthRuntime['getSnapshot']>
  const member = (id: string, permissions: string[] = []): AccountIdentitySession => ({
    user: { id, email: id + '@example.test', display_name: id, avatar_url: null },
    permissions,
    permissionAvailability: { status: 'available' },
  })
  let snapshot: Snapshot = { status: 'authenticated', session: member('first') }
  let update = () => {}
  const setSession = (session: AccountIdentitySession) => {
    act(() => {
      snapshot = { status: 'authenticated', session }
      update()
    })
  }
  runtime.mockReturnValue({
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      update = listener
      return () => {}
    },
    getAccessToken: async () => snapshot.status === 'authenticated' ? snapshot.session.user.id : null,
    start: vi.fn(),
    dispose: vi.fn(),
    signOut: vi.fn(),
  })
  const requests: { token: string | null; signal?: AbortSignal | null; resolve: (response: Response) => void }[] = []
  vi.stubGlobal('fetch', vi.fn<typeof fetch>((url, init) => {
    if (url === '/api/operations/me/access') {
      const token = new Headers(init?.headers).get('Authorization')
      return new Promise(resolve => requests.push({ token, signal: init?.signal, resolve }))
    }
    if (url === '/api/account/v1/me') return Promise.resolve(Response.json({}))
    return Promise.resolve(Response.json([]))
  }))

  render(<WebsitePortal />)
  const user = userEvent.setup()
  const openMenu = async () => user.click(await screen.findByRole('button', { name: 'Account menu' }))
  const ordinary = { memberDetailsEligible: false, memberships: [], responsibilities: [], orgRoles: [], entitlements: [], version: 'fixture' }
  const scoped = (role: string) => Response.json({
    ...ordinary,
    orgRoles: [{ role, assignmentId: 'grant', orgUnit: { id: 'unit', kind: 'family', name: 'Family' } }],
  })
  await waitFor(() => expect(requests.map(request => request.token)).toEqual(['Bearer first']))
  await openMenu()
  expect(screen.queryByRole('menuitem', { name: 'Admin' })).not.toBeInTheDocument()
  await act(() => requests[0].resolve(scoped('resource_manager')))
  expect(await screen.findByRole('menuitem', { name: 'Admin' })).toBeInTheDocument()

  setSession({
    ...member('first'),
    permissionAvailability: { status: 'unavailable', code: 'permission_unavailable' },
  })
  expect(screen.queryByRole('menuitem', { name: 'Admin' })).not.toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument()
  setSession(member('first'))
  expect(screen.getByRole('menuitem', { name: 'Admin' })).toBeInTheDocument()

  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  fireEvent(document, new Event('visibilitychange'))
  expect(requests).toHaveLength(1)
  visibility.mockReturnValue('visible')
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(requests).toHaveLength(2))
  expect(screen.queryByRole('menuitem', { name: 'Admin' })).not.toBeInTheDocument()

  fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }))
  await waitFor(() => expect(requests).toHaveLength(3))
  expect(requests[1].signal?.aborted).toBe(true)
  await act(() => requests[1].resolve(scoped('resource_manager')))
  expect(screen.queryByRole('menuitem', { name: 'Admin' })).not.toBeInTheDocument()

  setSession(member('second'))
  await waitFor(() => expect(requests.map(request => request.token)).toEqual(['Bearer first', 'Bearer first', 'Bearer first', 'Bearer second']))
  expect(requests[2].signal?.aborted).toBe(true)
  await act(() => {
    requests[2].resolve(scoped('reservation_approver'))
    requests[3].resolve(Response.json(ordinary))
  })
  await openMenu()
  expect(screen.queryByRole('menuitem', { name: 'Admin' })).not.toBeInTheDocument()

  setSession(member('third', ['cms:bulletins:read']))
  await waitFor(() => expect(requests[4]?.token).toBe('Bearer third'))
  await act(() => requests[4].resolve(new Response(null, { status: 503 })))
  await openMenu()
  expect(await screen.findByRole('menuitem', { name: 'Admin' })).toHaveAttribute('href', 'https://admin-test.alive.org.tw/')
})

it('replaces the previous member search on sign-in and ignores its late page', async () => {
  const auth = (id: string) => ({
    status: 'authenticated' as const,
    session: { user: { id, email: id + '@example.test', display_name: id, avatar_url: null },
      permissions: [], permissionAvailability: { status: 'available' as const } },
  })
  let snapshot = auth('first')
  let update = () => {}
  runtime.mockReturnValue({
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => { update = listener; return () => {} },
    getAccessToken: async () => snapshot.session.user.id,
    start: vi.fn(), dispose: vi.fn(), signOut: vi.fn(),
  })
  const room = { id: 'hall', key: 'hall', name: 'Old hall', kind: 'venue', approvalMode: 'manual' }
  let respond!: (value: Response) => void
  let signal: AbortSignal | null | undefined
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).startsWith('/api/operations/me/resource-search?')) {
      signal = init?.signal
      return new Promise<Response>(resolve => { respond = resolve })
    }
    if (url === '/api/operations/me/resources') return Response.json([
      snapshot.session.user.id === 'first' ? room : { ...room, name: 'New hall' },
    ])
    return Response.json({})
  }))
  render(<WebsitePortal />)
  fireEvent.click(await screen.findByText('Find by time'))
  fireEvent.click(screen.getByText('Check availability'))
  await waitFor(() => expect(signal).toBeDefined())
  act(() => { snapshot = auth('second'); update() })
  expect(await screen.findByText('New hall')).toBeVisible()
  expect(signal?.aborted).toBe(true)
  await act(async () => respond(Response.json({ items: [room], asOf: '2033-12-01T00:00:00Z' })))
  expect(screen.queryByText('Old hall')).toBeNull()
})
