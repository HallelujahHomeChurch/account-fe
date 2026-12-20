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
  expect(screen.queryByRole('menuitem', { name: 'Admin console' })).not.toBeInTheDocument()
  await act(() => requests[0].resolve(scoped('resource_manager')))
  expect(await screen.findByRole('menuitem', { name: 'Admin console' })).toBeInTheDocument()

  setSession({
    ...member('first'),
    permissionAvailability: { status: 'unavailable', code: 'permission_unavailable' },
  })
  expect(screen.queryByRole('menuitem', { name: 'Admin console' })).not.toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument()
  setSession(member('first'))
  expect(screen.getByRole('menuitem', { name: 'Admin console' })).toBeInTheDocument()

  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  fireEvent(document, new Event('visibilitychange'))
  expect(requests).toHaveLength(1)
  visibility.mockReturnValue('visible')
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(requests).toHaveLength(2))
  expect(screen.queryByRole('menuitem', { name: 'Admin console' })).not.toBeInTheDocument()

  fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }))
  await waitFor(() => expect(requests).toHaveLength(3))
  expect(requests[1].signal?.aborted).toBe(true)
  await act(() => requests[1].resolve(scoped('resource_manager')))
  expect(screen.queryByRole('menuitem', { name: 'Admin console' })).not.toBeInTheDocument()

  setSession(member('second'))
  await waitFor(() => expect(requests.map(request => request.token)).toEqual(['Bearer first', 'Bearer first', 'Bearer first', 'Bearer second']))
  expect(requests[2].signal?.aborted).toBe(true)
  await act(() => {
    requests[2].resolve(scoped('reservation_approver'))
    requests[3].resolve(Response.json(ordinary))
  })
  await openMenu()
  expect(screen.queryByRole('menuitem', { name: 'Admin console' })).not.toBeInTheDocument()

  setSession(member('third', ['cms:bulletins:read']))
  await waitFor(() => expect(requests[4]?.token).toBe('Bearer third'))
  await act(() => requests[4].resolve(new Response(null, { status: 503 })))
  await openMenu()
  expect(await screen.findByRole('menuitem', { name: 'Admin console' })).toHaveAttribute('href', 'https://admin-test.alive.org.tw/')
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
  fireEvent.click(await screen.findByText('Find available times'))
  fireEvent.click(screen.getByText('Check availability'))
  await waitFor(() => expect(signal).toBeDefined())
  act(() => { snapshot = auth('second'); update() })
  expect(await screen.findByText('New hall')).toBeVisible()
  expect(signal?.aborted).toBe(true)
  await act(async () => respond(Response.json({ items: [room], asOf: '2033-12-01T00:00:00Z' })))
  expect(screen.queryByText('Old hall')).toBeNull()
})

it.each(['offline', 503, 408] as const)(
  'keeps a verified member return draft through concurrent Account and Operations failures (%s), then clears it on account change',
  async (failure) => {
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
    let outage = false
    const failed = new Set<string>()
    const writes: string[] = []
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method === 'POST') writes.push(String(url))
      if (outage) {
        failed.add(String(url))
        if (failure === 'offline') throw new TypeError('offline')
        return Response.json({}, { status: failure })
      }
      if (url === '/api/account/v1/me')
        return Response.json({ ...snapshot.session.user, is_email_verified: true })
      if (url === '/api/operations/me/resources') return Response.json([])
      if (url === '/api/operations/me/resource-reservations') return Response.json([{
        id: 'van-trip', resourceKind: 'vehicle', resourceName: snapshot.session.user.id + ' van',
        canReturn: true, handoffState: 'return_unconfirmed', availableActions: [],
        status: 'approved', version: 1, startsAt: '2025-01-01T02:00:00Z', endsAt: '2025-01-01T03:00:00Z',
      }])
      return Response.json({})
    }))
    window.history.replaceState(null, '', '/reservations')
    try {
      render(<WebsitePortal />)
      const user = userEvent.setup()
      await user.click(await screen.findByText('Return vehicle'))
      await user.click(screen.getByLabelText('Report a problem'))
      await user.type(screen.getByLabelText('Describe the problem'), 'Mirror')
      const file = new File(['image'], 'mirror.jpg', { type: 'image/jpeg' })
      await user.upload(screen.getByLabelText('Photo (optional)'), file)
      outage = true
      await act(async () => { fireEvent.focus(window) })
      expect(failed.has('/api/account/v1/me')).toBe(true)
      expect(failed.has('/api/operations/me/resource-reservations')).toBe(true)
      expect(screen.getByLabelText('Describe the problem')).toHaveValue('Mirror')
      expect(screen.getByText('mirror.jpg')).toBeVisible()
      expect(screen.getByText('Confirm return')).toBeDisabled()
      outage = false
      await act(async () => { fireEvent.focus(window) })
      expect(screen.getByText('Confirm return')).toBeEnabled()
      expect(screen.getByLabelText('Describe the problem')).toHaveValue('Mirror')
      expect((screen.getByLabelText('Photo (optional)') as HTMLInputElement).files?.[0]).toBe(file)
      act(() => { snapshot = auth('second'); update() })
      expect(await screen.findByText('second van')).toBeVisible()
      expect(screen.queryByText('first van')).toBeNull()
      expect(screen.queryByDisplayValue('Mirror')).toBeNull()
      expect(screen.queryByText('mirror.jpg')).toBeNull()
      await user.click(screen.getByText('Return vehicle'))
      expect(screen.getByLabelText('Report a problem')).not.toBeChecked()
      expect(writes).toHaveLength(0)
    } finally {
      window.history.replaceState(null, '', '/')
    }
  },
)
