import {webcrypto} from 'node:crypto'
import { createNavigationPresentation } from '@hallelujahhomechurch/account-client'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import App, { PostLoginContinuation } from './App'
import { AuthProvider, useAuth, type AuthApi } from './auth/auth-context'
import { LocaleProvider } from './i18n/locale-context'
import { MemberDetailsClient, MemberSubjectClient } from './lib/member-details'
import { ApiError } from './lib/api'
import { clearLineLinkAutoContinue, markLineLinkAutoContinue } from './lib/line-link-intent'
import { clearPostLoginReturnTo, hasPostLoginReturnTo, savePostLoginReturnTo } from './auth/auth-routes'

const viewNonce = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
const lineConfirmationNonce = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'

const api: AuthApi = {
  login: async () => ({ access_token: 'token' }),
  refreshAccessToken: async () => null,
  me: async () => ({ id: 'u1', email: 'ray@example.com', first_name: 'Ray', last_name: 'Self' }),
  logout: async () => ({}),
}

const signedInApi: AuthApi = {
  ...api,
  refreshAccessToken: async () => 'token',
}

beforeEach(() => {
 vi.stubGlobal("crypto",webcrypto)
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})

afterEach(() => {
  clearLineLinkAutoContinue()
  clearPostLoginReturnTo()
  vi.unstubAllGlobals()
})

describe('App layout', () => {
  it('uses the existing Account unknown-route fallback for removed management URLs', async () => {
    const operationsApi = {getMyAccess: vi.fn().mockResolvedValue({memberDetailsEligible:false, responsibilities:[]}), listMyResources:vi.fn().mockResolvedValue([]), listManagedRoots:vi.fn()}
    render(<MemoryRouter initialEntries={['/organizations']}><LocaleProvider><AuthProvider api={signedInApi} operationsApi={operationsApi as never}><NavigationProbe /><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    await waitFor(() => expect(screen.getByTestId('route-path')).toHaveTextContent('/profile'))
    expect(operationsApi.listManagedRoots).not.toHaveBeenCalled()
  })

  it('restores the account shell without mounting profile or Operations requests before authentication', () => {
    const cached = createNavigationPresentation({key: 'hhc:navigation:account-web', allowedIds: ['shell', 'admin', 'organizations', 'resources']})
    cached.identify('previous-user')
    cached.capture('previous-user')('account', ['shell', 'admin'])
    cached.capture('previous-user')('operations', ['organizations'])
    const me = vi.fn()
    const operationsApi = {listMyResources: vi.fn(), getMyAccess: vi.fn()}
    const pendingApi = {...signedInApi, getSession: () => new Promise<never>(() => {}), me}
    render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={pendingApi} operationsApi={operationsApi as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    expect(screen.queryByRole('link', {name: 'Small group management'})).not.toBeInTheDocument()
    expect(screen.queryByDisplayValue('Ray')).not.toBeInTheDocument()
    expect(screen.queryByText('previous-user')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Account menu' })).not.toBeInTheDocument()
    expect(me).not.toHaveBeenCalled()
    expect(operationsApi.listMyResources).not.toHaveBeenCalled()
    expect(operationsApi.getMyAccess).not.toHaveBeenCalled()
  })

  it.each(['/profile', '/security', '/devices', '/notifications'])('does not load church statements on %s', async path => {
    const transport = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }))
    vi.stubGlobal('fetch', transport)
    render(<MemoryRouter initialEntries={[path]}><LocaleProvider><AuthProvider api={signedInApi}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    await screen.findByRole('heading', { level: 1 })
    expect(document.querySelector('.account-statement')).not.toBeInTheDocument()
    expect(transport.mock.calls.filter(([request]) => String(request instanceof Request ? request.url : request).includes('statements'))).toHaveLength(0)
  })

  it.each([['/devices', '/security'], ['/notifications', '/profile']])('redirects the legacy %s settings route', async (path, destination) => {
    render(<MemoryRouter initialEntries={[path]}><LocaleProvider><AuthProvider api={signedInApi}><NavigationProbe /><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    await waitFor(() => expect(screen.getByTestId('route-path')).toHaveTextContent(destination))
  })

  it.each([['/devices', 'devices'], ['/notifications', 'email-notifications']])('focuses the destination after the legacy %s redirect', async (path, id) => {
    render(<MemoryRouter initialEntries={[path]}><LocaleProvider><AuthProvider api={signedInApi}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    await waitFor(() => expect(document.getElementById(id)).toHaveFocus())
  })

  it('keeps post-login continuation inside the account content area', () => {
    savePostLoginReturnTo('/security')
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <LocaleProvider><PostLoginContinuation /></LocaleProvider>
      </MemoryRouter>,
    )

    expect(screen.getByRole('status', { name: 'Loading account...' })).toHaveClass('account-page-skeleton')
    expect(document.querySelector('.hhc-brand-loading-screen')).not.toBeInTheDocument()
  })

  it('rejects retired data requests even when the server still advertises DSR', async () => {
    render(
      <MemoryRouter initialEntries={['/data-requests']}>
        <LocaleProvider>
          <AuthProvider api={{ ...signedInApi, getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false, dsr: { enabled: true } }) }}>
            <NavigationProbe />
            <App />
          </AuthProvider>
        </LocaleProvider>
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByTestId('route-path')).toHaveTextContent('/profile'))
    expect(screen.queryByRole('link', { name: 'Data requests' })).not.toBeInTheDocument()
  })

  it('shows the resource destination only when Operations returns an eligible resource', async () => {
    const operationsApi = {
      listMyResources: vi.fn<() => Promise<Array<{ id: string; key: string; name: string; timezone: string }>>>(async () => []), getAvailability: vi.fn(), createReservation: vi.fn(), listMyReservations: vi.fn(), cancelReservation: vi.fn(),
    }
    const first = render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={signedInApi} operationsApi={operationsApi as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    await screen.findByRole('navigation', { name: 'Account navigation' })
    await waitFor(() => expect(operationsApi.listMyResources).toHaveBeenCalledOnce())
    expect(screen.queryByRole('link', { name: 'Room and vehicle booking' })).not.toBeInTheDocument()
    first.unmount()

    operationsApi.listMyResources.mockResolvedValue([{ id: 'resource-1', key: 'main-hall', name: 'Main hall', timezone: 'Asia/Taipei' }])
    render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={signedInApi} operationsApi={operationsApi as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    expect(await screen.findByRole('link', { name: 'Room and vehicle booking' })).toHaveAttribute('href', '/resources')
  })

  it('shows unit management in desktop and mobile navigation only for active responsibilities', async () => {
    const operationsApi = {
      listMyResources: vi.fn().mockResolvedValue([]),
      getMyAccess: vi.fn().mockResolvedValue({ churchMembership: { id: 'church-member' }, responsibilities: [{ responsibilityId: 'r1', orgUnit: { id: 'unit', kind: 'family', name: 'Family' } }], memberships: [], orgRoles: [], entitlements: [], version: '1' }),
    }
    render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={signedInApi} operationsApi={operationsApi as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    expect(screen.queryByRole('link', { name: 'Small group management' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open navigation' })).not.toBeInTheDocument()
  })

  it('keeps the focused desktop navigation after consolidating settings', async () => {
    const operationsApi = {
      listMyResources: vi.fn().mockResolvedValue([]),
      getMyAccess: vi.fn().mockResolvedValue({ churchMembership: { id: 'church-member' }, responsibilities: [{ responsibilityId: 'r1' }] }),
    }
    render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={{ ...signedInApi, getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false, dsr: { enabled: true } }) }} operationsApi={operationsApi as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    const navigation = await screen.findByRole('navigation', { name: 'Account navigation' })
    await within(navigation).findByRole('link', { name: 'Personal info' })
    expect(within(navigation).getAllByRole('link').map(link => link.textContent)).toEqual(['Personal info', 'Security'])
  })

  it('surfaces resource lookup failures instead of treating them as no eligible resources', async () => {
    const operationsApi = { listMyResources: vi.fn().mockRejectedValue(new Error('HTTP 500')) }
    render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={signedInApi} operationsApi={operationsApi as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByRole('link', { name: 'Room and vehicle booking' })).toHaveAttribute('href', '/resources')
    expect(alert).not.toHaveTextContent('HTTP 500')
    await userEvent.click(within(alert).getByRole('link'))
    expect(await screen.findByRole('link', { name: 'Room and vehicle booking' })).toHaveAttribute('href', 'https://booking-test.alive.org.tw/')
  })

  it('consumes a social sign-in continuation after the authenticated profile return', async () => {
    savePostLoginReturnTo('/security')
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <LocaleProvider><AuthProvider api={{
          ...signedInApi,
          getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false, dsr: { enabled: true } }),
        }}><NavigationProbe /><App /></AuthProvider></LocaleProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'Security' })).toBeInTheDocument()
    expect(screen.getByTestId('route-path')).toHaveTextContent('/security')
    expect(sessionStorage.getItem('hhc_account_post_login_return_to')).toBeNull()
  })
  it('uses the shared branded loading screen until protected-route bootstrap finishes', () => {
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <AuthProvider api={{ ...api, refreshAccessToken: () => new Promise(() => undefined) }}>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(screen.getByRole('status')).toHaveClass('hhc-brand-loading-screen')
    expect(screen.getByText('Loading account...')).toBeInTheDocument()
    expect(document.querySelector('.auth-shell-skeleton')).not.toBeInTheDocument()
  })

  it('does not show account navigation on the login route', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider api={api}>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(screen.queryByRole('navigation', { name: /account navigation/i })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /hallelujah home church/i })).toBeInTheDocument()
  })

  it('does not show account navigation on email recovery routes', async () => {
    render(
      <MemoryRouter initialEntries={['/forgot-password']}>
        <AuthProvider api={api}>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(screen.queryByRole('navigation', { name: /account navigation/i })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /forgot password/i })).toBeInTheDocument()
  })

  it('redirects protected account routes before rendering account navigation', async () => {
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <AuthProvider api={api}>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: /hallelujah home church/i })).toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: /account sections/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: /account navigation/i })).not.toBeInTheDocument()
  })

  it('returns to LINE binding after login and MFA verification', async () => {
    const getLineLinkIntent = vi.fn(async () => ({
      line_account_name: 'HHC Official LINE',
      view_nonce: viewNonce,
      expires_at: '2026-07-28T10:10:00Z',
    }))
    const prepareLineLinkIntent = vi.fn(async () => ({
      return_url: `https://line.me/R/oaMessage/%40hhc_official/?HHC_ACCOUNT_LINK_V1%3A${lineConfirmationNonce}`,
    }))
    const bindingApi: AuthApi = {
      login: async () => ({ mfa_type: 'verification_required', mfa_token: 'mfa-token' }),
      verifyMfa: async () => ({ access_token: 'access-token' }),
      refreshAccessToken: async () => null,
      me: async () => ({ id: 'u1', email: 'ray@example.com' }),
      logout: async () => ({}),
      getLineLinkIntent,
      prepareLineLinkIntent,
    }

    render(
      <MemoryRouter initialEntries={['/line/bind']}>
        <LocaleProvider>
          <AuthProvider api={bindingApi}>
            <App />
          </AuthProvider>
        </LocaleProvider>
      </MemoryRouter>,
    )

    await userEvent.click(await screen.findByRole('button', { name: 'Sign in to continue' }))
    await userEvent.type(await screen.findByLabelText('Email'), 'ray@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await userEvent.type(await screen.findByLabelText('Verification code'), '123456')
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))

    expect(await screen.findByRole('button', { name: 'Confirm link' })).toBeInTheDocument()
    expect(getLineLinkIntent).toHaveBeenCalledTimes(2)
    expect(prepareLineLinkIntent).not.toHaveBeenCalled()
  })

  it('returns a social login callback from profile to the pending LINE intent', async () => {
    markLineLinkAutoContinue()
    savePostLoginReturnTo('/data-requests')
    const prepareLineLinkIntent = vi.fn(async () => ({
      return_url: `https://line.me/R/oaMessage/%40hhc_official/?HHC_ACCOUNT_LINK_V1%3A${lineConfirmationNonce}`,
    }))
    const bindingApi: AuthApi = {
      ...signedInApi,
      getLineLinkIntent: async () => ({
        line_account_name: 'HHC Official LINE',
        view_nonce: viewNonce,
        expires_at: '2026-08-08T10:10:00Z',
      }),
      prepareLineLinkIntent,
    }

    render(
      <MemoryRouter initialEntries={['/profile']}>
        <LocaleProvider>
          <AuthProvider api={bindingApi}>
            <App />
          </AuthProvider>
        </LocaleProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('button', { name: 'Confirm link' })).toBeInTheDocument()
    expect(prepareLineLinkIntent).not.toHaveBeenCalled()
    expect(hasPostLoginReturnTo()).toBe(true)
  })

  it.each([
    new ApiError(409, 'conflict', 'ACC_LINE_IDENTITY_CONFLICT'),
    new ApiError(410, 'expired', 'ACC_LINE_BINDING_INVALID'),
    new ApiError(503, 'unavailable'),
  ])('does not redirect Back to a failed LINE intent after %s', async (failure) => {
    markLineLinkAutoContinue()
    const getLineLinkIntent = vi.fn().mockRejectedValue(failure)

    render(
      <MemoryRouter initialEntries={['/profile', '/line/bind']} initialIndex={1}>
        <LocaleProvider>
          <AuthProvider api={{ ...signedInApi, getLineLinkIntent }}>
            <NavigationProbe />
            <App />
          </AuthProvider>
        </LocaleProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Go back' }))

    await waitFor(() => expect(screen.getByTestId('route-path')).toHaveTextContent('/profile'))
    expect(getLineLinkIntent).toHaveBeenCalledTimes(1)
  })

  it('shows account navigation and account menu for signed-in account routes', async () => {
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <AuthProvider api={signedInApi}>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('complementary', { name: /account sections/i })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: /account navigation/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/account menu/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/account menu/i).closest('.hhc-account-menu')).toBeInTheDocument()
    expect(document.querySelector('.account-header')).toHaveClass('account-header')
    expect(screen.queryByRole('link', { name: 'Devices' })).not.toBeInTheDocument()
    expect(document.title).toBe('Account | Hallelujah Home Church')
  })

  it('shows a dismissible avatar account dropdown', async () => {
    const user = userEvent.setup()

    render(
      <MemoryRouter initialEntries={['/profile']}>
        <AuthProvider api={signedInApi}>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    )

    await user.click(await screen.findByLabelText(/account menu/i))
    const productLinks = await screen.findAllByRole('menuitem')
    expect(productLinks.map((item) => item.textContent)).toEqual([
      'Official site',
      'Account',
      'Booking',
      'Sign out',
    ])
    expect(productLinks[0]).toHaveAttribute('href', 'https://www-test.alive.org.tw/en')
    expect(productLinks[1]).toHaveAttribute('href', 'https://account-test.alive.org.tw/profile')
    expect(productLinks[2]).toHaveAttribute('href', 'https://booking-test.alive.org.tw/')
    expect(screen.queryByRole('menuitem', { name: /Projection system/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Admin' })).not.toBeInTheDocument()
    expect(
      document.querySelector('.hhc-account-menu__identity-text[title="ray@example.com"]'),
    ).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(
      document.querySelector('.hhc-account-menu__identity-text[title="ray@example.com"]'),
    ).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText(/account menu/i)).toHaveFocus())

    await user.click(screen.getByLabelText(/account menu/i))
    expect(await screen.findByRole('menuitem', { name: 'Official site' })).toBeInTheDocument()

    await user.click(document.body)
    expect(
      document.querySelector('.hhc-account-menu__identity-text[title="ray@example.com"]'),
    ).not.toBeInTheDocument()
  })

  it('keeps the signed-in session on a failed menu sign-out and closes it after retry', async () => {
    const logout = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(undefined)
    const navigateAfterLogout = vi.fn()
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/profile']}><AuthProvider api={{ ...signedInApi, logout }} navigateAfterLogout={navigateAfterLogout}><App /></AuthProvider></MemoryRouter>)
    const signOut = async () => {
      await user.click(await screen.findByRole('button', { name: 'Account menu' }))
      await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }))
    }
    await signOut()
    expect(await screen.findByText('Unable to sign out. Try again.')).toBeInTheDocument()
    expect(navigateAfterLogout).not.toHaveBeenCalled()
    await signOut()
    await waitFor(() => expect(navigateAfterLogout).toHaveBeenCalledExactlyOnceWith('/login?signed_out=1'))
    expect(screen.queryByRole('button', { name: 'Account menu' })).not.toBeInTheDocument()
  })

  it.each(['dsr:read', 'dsr:manage'])('does not expose Admin for retired %s grants', async (permission) => {
    const cached = createNavigationPresentation({key: 'hhc:navigation:account-web', allowedIds: ['shell', 'admin', 'organizations', 'resources']})
    cached.identify('u1'); cached.capture('u1')('account', ['shell', 'admin'])
    const api: AuthApi = {...signedInApi, me: async () => ({id: 'u1', email: 'ray@example.com', permissions: [permission]})}
    render(<MemoryRouter initialEntries={['/profile']}><AuthProvider api={api}><App /></AuthProvider></MemoryRouter>)
    await userEvent.click(await screen.findByLabelText(/account menu/i))
    expect(screen.getByRole('menuitem', {name: 'Sign out'})).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', {name: 'Admin'})).not.toBeInTheDocument()
  })

  it.each(['*', 'cms:pages:read', 'iam:service-principals:read', 'cms:recordings:read'])('shows admin management for %s', async (permission) => {
    const user = userEvent.setup()
    const adminApi: AuthApi = {
      ...signedInApi,
      me: async () => ({
        id: 'u1',
        email: 'ray@example.com',
        first_name: 'Ray',
        last_name: 'Self',
        permissions: [permission],
      }),
    }

    render(
      <MemoryRouter initialEntries={['/profile']}>
        <AuthProvider api={adminApi}>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    )

    await user.click(await screen.findByLabelText(/account menu/i))
    const productLinks = await screen.findAllByRole('menuitem')
    expect(productLinks.map((item) => item.textContent)).toEqual([
      'Official site',
      'Account',
      'Booking',
      'Admin',
      'Sign out',
    ])
    expect(screen.getByRole('menuitem', { name: 'Admin' })).toHaveAttribute(
      'href',
      'https://admin-test.alive.org.tw/',
    )
  })

  it.each([
    ['revoked', false],
    ['unavailable', false],
    ['unavailable', true],
  ] as const)('clears Admin for the same production session when permissions become %s (scoped grant: %s)', async (result, scoped) => {
    const permission = 'cms:bulletins:read'
    const user = { id: 'u1', email: 'ray@example.test', display_name: 'Ray', avatar_url: null }
    let initial = true
    const getSession = vi.fn(() => ({
      authenticated: true,
      user,
      permissions: !scoped && (initial || result === 'unavailable') ? [permission] : [],
      permission_availability: initial || result === 'revoked'
        ? { status: 'available' }
        : { status: 'unavailable', code: 'permission_unavailable' },
    }))
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async request => {
      const path = request instanceof Request ? new URL(request.url).pathname : String(request)
      if (path.endsWith('/session')) return Response.json(getSession())
      if (path.endsWith('/csrf-token')) return Response.json({ csrf_token: 'fixture' })
      if (path.endsWith('/session/access-token')) return Response.json({ access_token: 'fixture', expires_in: 3600 })
      if (path.endsWith('/me')) return Response.json({ ...user, permissions: [permission] })
      return Response.json({}, { status: 404 })
    }))
    const snapshot = {
      memberDetailsEligible: false,
      memberships: [],
      responsibilities: [],
      orgRoles: [{ role: 'resource_manager', assignmentId: 'grant', orgUnit: { id: 'unit', kind: 'family', name: 'Family' } }],
      entitlements: [],
      version: 'fixture',
    }
    let finishScopedRecheck: ((value: typeof snapshot) => void) | undefined
    const getMyAccess = scoped
      ? vi.fn<() => Promise<typeof snapshot>>()
        .mockResolvedValueOnce(snapshot)
        .mockImplementation(() => new Promise(resolve => { finishScopedRecheck = resolve }))
      : vi.fn().mockRejectedValue(new Error('Operations unavailable'))
    const operationsApi = { listMyResources: vi.fn().mockResolvedValue([]), getMyAccess }
    render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider operationsApi={operationsApi as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }))
    expect(await screen.findByRole('menuitem', { name: 'Admin' })).toBeInTheDocument()
    const priorChecks = getSession.mock.calls.length
    initial = false
    fireEvent.focus(window)
    await waitFor(() => expect(getSession.mock.calls.length).toBeGreaterThan(priorChecks))
    if (scoped) {
      await waitFor(() => expect(finishScopedRecheck).toBeDefined())
      await act(() => finishScopedRecheck?.(snapshot))
    }
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Admin' })).not.toBeInTheDocument())
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument()
  })

  it.each([false, true])('always keeps four Account mobile destinations with organization permission %s', async allowed => {
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query === '(max-width: 767px)', media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() })))
    const operationsApi = { listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({ churchMembership: {}, responsibilities: allowed ? [{ responsibilityId: 'r1' }] : [] }) }
    render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={signedInApi} operationsApi={operationsApi as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    await screen.findByRole('heading', { level: 1 })
    await waitFor(() => expect(operationsApi.getMyAccess).toHaveBeenCalled())
    const nav = screen.getByRole('navigation', { name: 'Account navigation' })
    await waitFor(() => expect(within(nav).getAllByRole('link').length + within(nav).getAllByRole('button').length).toBe(4))
    expect(screen.queryByRole('button', { name: /open navigation/i })).not.toBeInTheDocument()
    expect(document.querySelector('.account-header .hhc-account-menu')).not.toBeInTheDocument()
    expect(within(nav).getByRole('button', { name: 'My account' })).toBeInTheDocument()
    expect(within(nav).getByText('Me')).toBeVisible()
  })

  it('keeps sidebar positions stable and removes protected links during a focus recheck', async () => {
    const family = {
      listMyFamilyRequests:vi.fn(),submitFamilyRequest:vi.fn(),listFamilyRequests:vi.fn(),reviewFamilyRequest:vi.fn(),
      searchFamily:vi.fn(),listFamilyLinks:vi.fn().mockResolvedValue({items:[]}),changeFamilyLink:vi.fn(),
    }
    let finish!: (result:Response)=>void
    const delayed = new Promise<Response>(resolve=>{finish=resolve})
    const transport=vi.fn().mockResolvedValueOnce(new Response(null,{status:200})).mockReturnValue(delayed)
    const account:AuthApi={...signedInApi,family,memberTransportFetch:transport,
      getAuthCapabilities:async()=>({providers:[],registrationEnabled:false,memberDetailsEnabled:true,memberProfileSelfEnabled:true,familyLinksEnabled:true})}
    const operations={getMyAccess:vi.fn().mockResolvedValue({memberDetailsEligible:true,responsibilities:[]}),listMyResources:vi.fn().mockResolvedValue([])}
    render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><App/></AuthProvider></LocaleProvider></MemoryRouter>)
    const nav=await screen.findByRole('navigation',{name:'Account navigation'})
    await within(nav).findByRole('link',{name:'Member details'})
    const labels=()=>Array.from(nav.children,item=>item.textContent)
    const before=labels()
    fireEvent.focus(window)
    await waitFor(()=>expect(transport).toHaveBeenCalledTimes(2))
    expect(labels()).toEqual(before)
    expect(within(nav).queryByRole('link',{name:'Member details'})).toBeNull()
    await act(async()=>finish(new Response(null,{status:200})))
    expect(await within(nav).findByRole('link',{name:'Member details'})).toBeVisible()
    expect(labels()).toEqual(before)
  })

  it('reserves the mobile member position until authorization without revealing a link', async () => {
    vi.stubGlobal('matchMedia', (query:string) => ({ matches:query === '(max-width: 767px)', media:query, addEventListener:vi.fn(), removeEventListener:vi.fn() }))
    let allow!: (result: Response) => void
    const check = new Promise<Response>(resolve => { allow = resolve })
    const account: AuthApi = { ...signedInApi,
      getAuthCapabilities: async () => ({providers:[], registrationEnabled:false, memberDetailsEnabled:true, memberProfileSelfEnabled:true}),
      memberTransportFetch: vi.fn().mockReturnValue(check),
    }
    const operations = {listMyResources:vi.fn().mockResolvedValue([]),getMyAccess:vi.fn().mockResolvedValue({memberDetailsEligible:true,responsibilities:[]})}
    render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    const nav = await screen.findByRole('navigation',{name:'Account navigation'})
    expect(await within(nav).findByText('Member')).toBeVisible()
    expect(within(nav).queryByRole('link',{name:'Member details'})).toBeNull()
    await act(async () => allow(new Response(null,{status:200})))
    expect(await within(nav).findByRole('link',{name:'Member details'})).toHaveAttribute('href','/profile/member-details')
    expect(screen.queryByRole('button',{name:'Member details'})).toBeNull()
  })

  it('opens More without changing the current page and navigates to the first available data request item', async () => {
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query === '(max-width: 767px)', media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() })))
    const account = { ...signedInApi, getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false, emailCorrectionEnabled: true }) }
    render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={account}><NavigationProbe /><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    await userEvent.click(await screen.findByRole('button', { name: 'More' }))
    expect(screen.getByTestId('route-path')).toHaveTextContent('/profile')
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
    expect(screen.getByRole('menuitem')).toHaveTextContent('Data requests')
    expect(within(screen.getByRole('navigation', { name: 'Account navigation' })).getByRole('link', { name: 'Personal info' })).toHaveAttribute('aria-current', 'page')
  })

  it('localizes the account brand and legal links using canonical public routes', async () => {
    document.cookie = 'hhc_locale=zh-Hant; Path=/'

    render(
      <MemoryRouter initialEntries={['/profile']}>
        <LocaleProvider>
          <AuthProvider api={signedInApi}>
            <App />
          </AuthProvider>
        </LocaleProvider>
      </MemoryRouter>,
    )

    expect((await screen.findAllByText('HHC 帳戶')).length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: '隱私權' })).toHaveAttribute(
      'href',
      'https://www.alive.org.tw/zh-Hant/privacy-policy',
    )
    expect(screen.getByRole('link', { name: '隱私權' })).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('link', { name: '使用條款' })).toHaveAttribute(
      'href',
      'https://www.alive.org.tw/zh-Hant/terms-of-use',
    )
  })
})

function NavigationProbe() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <button onClick={() => void navigate(-1)} type="button">Go back</button>
      <span data-testid="route-path">{location.pathname}</span>
    </>
  )
}

it.each([
 { enabled: false, eligible: true },
 { enabled: true, eligible: false },
 { enabled: true, eligible: undefined },
])('hides private member entry for missing rollout or effective church eligibility $enabled/$eligible', async ({ enabled, eligible }) => {
 const memberTransportFetch = vi.fn()
 const account: AuthApi = { ...signedInApi, getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false, memberDetailsEnabled: enabled }), memberTransportFetch }
 const operations = { listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({ churchMembership: { id: 'member' }, responsibilities: [], memberDetailsEligible: eligible }) }
 render(<MemoryRouter initialEntries={['/profile/member-details']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><NavigationProbe /><App /></AuthProvider></LocaleProvider></MemoryRouter>)
 await waitFor(() => expect(screen.getByTestId('route-path')).toHaveTextContent(/^\/profile$/))
 expect(screen.queryByRole('button', { name: 'Member details' })).not.toBeInTheDocument()
 expect(memberTransportFetch).not.toHaveBeenCalled()
})
it('shows a private-page button only for the explicit rollout and effective church member flag', async () => {
 const account: AuthApi = { ...signedInApi, getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false, memberDetailsEnabled: true }), memberTransportFetch: vi.fn().mockResolvedValue(new Response(null, { status: 200 })) }
 const operations = { listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({ churchMembership: { id: 'member' }, responsibilities: [], memberDetailsEligible: true }) }
 render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
 const entry = await screen.findByRole('button', { name: 'Member details' })
 expect(entry.closest('.settings-card')).toContainElement(screen.getByText('Appearance'))
 expect(document.querySelectorAll('.settings-card')).toHaveLength(1)
 expect(screen.queryByText('These private details do not appear on your general profile.')).not.toBeInTheDocument()
 expect(screen.queryByLabelText('Family name')).not.toBeInTheDocument()
})

it.each([true,false])('one refresh per foreground transition, restore only original session %s', async same => {
 const load = vi.spyOn(MemberDetailsClient.prototype,'load').mockResolvedValue({details:{familyName:'Synthetic',givenName:null,gender:null,identityDocument:null,mobile:null},etag:null})
 const session = vi.spyOn(MemberDetailsClient.prototype,'binding','get').mockReturnValue('session-one')
 const memberTransportFetch=vi.fn().mockImplementation(async()=>new Response(null,{status:200}))
 const account: AuthApi={...signedInApi, getAuthCapabilities:async()=>({providers:[],registrationEnabled:false,memberDetailsEnabled:true}),memberTransportFetch}
 const getMyAccess=vi.fn().mockResolvedValue({responsibilities:[],memberDetailsEligible:true})
 const operations={listMyResources:vi.fn().mockResolvedValue([]),getMyAccess}
 try {
 render(<MemoryRouter initialEntries={['/profile/member-details']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
 await userEvent.type(await screen.findByLabelText('Family name'),'Draft')
 getMyAccess.mockRejectedValueOnce(new Error('offline'))
 fireEvent.focus(window)
 fireEvent(document,new Event('visibilitychange'))
 const retry=await screen.findByRole('button',{name:'Reload'})
 expect(screen.queryByLabelText('Family name')).toBeNull()
 expect(getMyAccess).toHaveBeenCalledTimes(2)
 if(!same)session.mockReturnValue('session-two')
 await userEvent.click(retry)
 expect(await screen.findByLabelText('Family name')).toHaveValue(same?'SyntheticDraft':'Synthetic')
 expect(load).toHaveBeenCalledTimes(2)
 }finally{load.mockRestore();session.mockRestore()}
})

it.each([403])('hides the private entry when backend collection authorization returns %s', async status => {
 const memberTransportFetch = vi.fn().mockResolvedValue(new Response(null, { status }))
 const account: AuthApi = { ...signedInApi, getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false, memberDetailsEnabled: true }), memberTransportFetch }
 const operations = { listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({ churchMembership: { id: 'member' }, responsibilities: [], memberDetailsEligible: true }) }
 render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
 await waitFor(() => expect(memberTransportFetch).toHaveBeenCalledWith('/member-details/transport-key', expect.objectContaining({ method: 'GET' })))
 expect(screen.queryByRole('button', { name: 'Member details' })).not.toBeInTheDocument()
})

it('waits for backend collection authorization on a direct private-page visit', async () => {
 let authorize!: (response: Response) => void
 const response = new Promise<Response>(resolve => { authorize = resolve })
 const memberTransportFetch = vi.fn(() => response)
 const load = vi.spyOn(MemberDetailsClient.prototype, 'load').mockResolvedValue({ details: null, etag: null })
 const account: AuthApi = { ...signedInApi, getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false, memberDetailsEnabled: true }), memberTransportFetch }
 const operations = { listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({ churchMembership: { id: 'member' }, responsibilities: [], memberDetailsEligible: true }) }
 try {
  render(<MemoryRouter initialEntries={['/profile/member-details']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><NavigationProbe /><App /></AuthProvider></LocaleProvider></MemoryRouter>)
  await waitFor(() => expect(memberTransportFetch).toHaveBeenCalled())
  expect(screen.getByTestId('route-path')).toHaveTextContent('/profile/member-details')
  authorize(new Response(null, { status: 200 }))
  expect(await screen.findByLabelText('Family name')).toBeInTheDocument()
 } finally { load.mockRestore() }
})

it('waits on a direct private-page visit when capabilities arrive after church access', async () => {
 let releaseCapabilities!: (value: Awaited<ReturnType<NonNullable<AuthApi['getAuthCapabilities']>>>) => void
 const capabilities = new Promise<Awaited<ReturnType<NonNullable<AuthApi['getAuthCapabilities']>>>>(resolve => { releaseCapabilities = resolve })
 const memberTransportFetch = vi.fn().mockResolvedValue(new Response(null, { status: 200 }))
 const load = vi.spyOn(MemberDetailsClient.prototype, 'load').mockResolvedValue({ details: null, etag: null })
 const account: AuthApi = { ...signedInApi, getAuthCapabilities: () => capabilities, memberTransportFetch }
 const getMyAccess = vi.fn().mockResolvedValue({ churchMembership: { id: 'member' }, responsibilities: [], memberDetailsEligible: true })
 const operations = { listMyResources: vi.fn().mockResolvedValue([]), getMyAccess }
 try {
  render(<MemoryRouter initialEntries={['/profile/member-details']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><NavigationProbe /><App /></AuthProvider></LocaleProvider></MemoryRouter>)
  await waitFor(() => expect(getMyAccess).toHaveBeenCalled())
  releaseCapabilities({ providers: [], registrationEnabled: false, memberDetailsEnabled: true })
  expect(await screen.findByLabelText('Family name')).toBeInTheDocument()
  expect(screen.getByTestId('route-path')).toHaveTextContent('/profile/member-details')
 } finally { load.mockRestore() }
})

it.each(['resource_manager', 'reservation_approver'])('refreshes %s access on a visible tab and page restore without restoring a late grant', async role => {
  const scoped = {
    memberDetailsEligible: false,
    memberships: [],
    responsibilities: [],
    orgRoles: [{ role, assignmentId: 'grant', orgUnit: { id: 'unit', kind: 'family', name: 'Family' } }],
    entitlements: [],
    version: 'fixture',
  }
  const requests: { signal: AbortSignal; resolve: (value: typeof scoped) => void; reject: (error: Error) => void }[] = []
  const getMyAccess = vi.fn<(signal: AbortSignal) => Promise<typeof scoped>>()
    .mockResolvedValueOnce(scoped)
    .mockImplementation(signal => new Promise((resolve, reject) => requests.push({ signal, resolve, reject })))
  const operationsApi = { listMyResources: vi.fn().mockResolvedValue([]), getMyAccess }
  const visibility = vi.spyOn(document, 'visibilityState', 'get')
  try {
    render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={signedInApi} operationsApi={operationsApi as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }))
    expect(await screen.findByRole('menuitem', { name: 'Admin' })).toHaveAttribute('href', 'https://admin-test.alive.org.tw/')

    visibility.mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    expect(requests).toHaveLength(0)
    visibility.mockReturnValue('visible')
    fireEvent(document, new Event('visibilitychange'))
    expect(requests).toHaveLength(1)
    expect(screen.queryByRole('menuitem', { name: 'Admin' })).not.toBeInTheDocument()

    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }))
    expect(requests).toHaveLength(2)
    expect(requests[0].signal.aborted).toBe(true)
    await act(() => requests[0].resolve(scoped))
    expect(screen.queryByRole('menuitem', { name: 'Admin' })).not.toBeInTheDocument()
    await act(() => requests[1].reject(new Error('Operations unavailable')))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Official site', 'Account', 'Booking', 'Sign out'])
  } finally {
    visibility.mockRestore()
  }
})

it('does not show cached small group avatar access while the current lookup fails',async()=>{
 const cached=createNavigationPresentation({key:'hhc:navigation:account-web',allowedIds:['shell','admin','organizations','resources']});
 cached.identify('u1');cached.capture('u1')('account',['shell']);cached.capture('u1')('operations',['organizations']);
 const operationsApi={listMyResources:vi.fn().mockResolvedValue([]),getMyAccess:vi.fn().mockRejectedValue(new Error('unavailable'))};
 render(<MemoryRouter initialEntries={['/profile']}><AuthProvider api={signedInApi} operationsApi={operationsApi as never}><App/></AuthProvider></MemoryRouter>);
 await userEvent.click(await screen.findByLabelText(/account menu/i));
 expect(await screen.findByRole('menuitem',{name:'Official site'})).toBeInTheDocument();
 expect(screen.queryByRole('menuitem',{name:'Admin'})).not.toBeInTheDocument();
});


it('has no management destinations in navigation or feature search for a delegated manager', async () => {
 const operationsApi = {listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({churchMembership: {}, responsibilities: [{responsibilityId: 'r'}]})}
 render(<MemoryRouter initialEntries={['/profile']}><AuthProvider api={signedInApi} operationsApi={operationsApi as never}><App /></AuthProvider></MemoryRouter>)
 await screen.findByRole('heading', {name: 'Personal info'})
 expect(screen.queryByRole('link', {name: 'Small group management'})).not.toBeInTheDocument()
 await userEvent.click(screen.getByRole('button', {name: 'Search account settings'}))
 await userEvent.type(screen.getByRole('searchbox'), 'Small group{Enter}')
 expect(await screen.findByRole('dialog')).not.toHaveTextContent('Small group management')
})

it('temporary failure stays on member route and rechecks access on retry', async () => {
 const memberTransportFetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValue(new Response(null, { status: 403 }))
 const account: AuthApi = { ...signedInApi, getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false, memberDetailsEnabled: true }), memberTransportFetch }
 const operations = { listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({ responsibilities: [], memberDetailsEligible: true }) }
 render(<MemoryRouter initialEntries={['/profile/member-details']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><NavigationProbe /><App /></AuthProvider></LocaleProvider></MemoryRouter>)
 const retry = await screen.findByRole('button', { name: 'Reload' })
 expect(screen.getByTestId('route-path')).toHaveTextContent('/profile/member-details')
 await userEvent.click(retry)
 await waitFor(() => expect(screen.getByTestId('route-path').textContent).toBe('/profile'))
 expect(operations.getMyAccess).toHaveBeenCalledTimes(2)
})

it('lets profile retry an unavailable membership check without granting access', async()=>{
 const account:AuthApi={...signedInApi,getAuthCapabilities:async()=>({providers:[],registrationEnabled:false,memberDetailsEnabled:true}),memberTransportFetch:vi.fn().mockResolvedValue(new Response(null,{status:200}))}
 const operations={listMyResources:vi.fn().mockResolvedValue([]),getMyAccess:vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({responsibilities:[],memberDetailsEligible:true})}
 render(<MemoryRouter initialEntries={['/profile']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><App/></AuthProvider></LocaleProvider></MemoryRouter>)
 const retry=await screen.findByRole('button',{name:'Reload'})
 expect(screen.queryByRole('button',{name:'Member details'})).toBeNull()
 await userEvent.click(retry)
 expect(await screen.findByRole('button',{name:'Member details'})).toBeEnabled()
})

it('retries a failed capability dependency on the member route',async()=>{
 const getAuthCapabilities=vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({providers:[],registrationEnabled:false,memberDetailsEnabled:true})
 const memberTransportFetch=vi.fn().mockResolvedValue(new Response(null,{status:403}))
 const account:AuthApi={...signedInApi,getAuthCapabilities,memberTransportFetch}
 const operations={listMyResources:vi.fn().mockResolvedValue([]),getMyAccess:vi.fn().mockResolvedValue({responsibilities:[],memberDetailsEligible:true})}
 render(<MemoryRouter initialEntries={['/profile/member-details']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><NavigationProbe/><App/></AuthProvider></LocaleProvider></MemoryRouter>)
 await userEvent.click(await screen.findByRole('button',{name:'Reload'}))
 await waitFor(()=>expect(screen.getByTestId('route-path').textContent).toBe('/profile'))
 expect(getAuthCapabilities.mock.calls.length).toBeGreaterThan(1)
 expect(memberTransportFetch).toHaveBeenCalled()
})

it('offers retry if initial capability lookup never returns',async()=>{
 vi.useFakeTimers()
 try{
  const account:AuthApi={...signedInApi,getAuthCapabilities:()=>new Promise(()=>{})}
  const operations={listMyResources:vi.fn().mockResolvedValue([]),getMyAccess:vi.fn().mockResolvedValue({responsibilities:[],memberDetailsEligible:true})}
  render(<MemoryRouter initialEntries={['/profile/member-details']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><App/></AuthProvider></LocaleProvider></MemoryRouter>)
  await act(async()=>{await vi.advanceTimersByTimeAsync(31000)})
  expect(screen.getByRole('button',{name:'Reload'})).toBeEnabled()
 }finally{vi.useRealTimers()}
})

describe('Private profile sections', () => {
  function open(enabled: boolean, path = '/profile/sections', eligible = true) {
    const send = vi.fn().mockResolvedValue(new Response(null, {status: 403}))
    const account: AuthApi = {...signedInApi, memberTransportFetch: send, getAuthCapabilities: async () => ({
      providers: [], registrationEnabled: false, memberProfileEditEnabled: enabled,
    })}
    const operations = {getMyAccess: vi.fn().mockResolvedValue({memberDetailsEligible:eligible,responsibilities:[]}),listMyResources:vi.fn().mockResolvedValue([])}
    render(<MemoryRouter initialEntries={[path]}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><NavigationProbe/><App/></AuthProvider></LocaleProvider></MemoryRouter>)
    return send
  }
  it('uses the existing profile button for eligible members with the new editor', async () => {
    const send = open(true, '/profile')
    await userEvent.click(await screen.findByRole('button', { name: 'Private details' }))
    await screen.findByLabelText('Authenticator code')
    expect(screen.getByTestId('route-path')).toHaveTextContent('/profile/sections')
    expect(send).not.toHaveBeenCalled()
  })
  it.each([true, false])('resolves the old bookmark only after checking eligibility (%s)', async eligible => {
    const send = open(true, '/profile/member-details', eligible)
    await waitFor(() => expect(screen.getByTestId('route-path').textContent).toBe(eligible ? '/profile/sections' : '/profile'))
    expect(screen.queryByRole('button', { name: 'Private details' })).not.toBeInTheDocument()
    expect(send).not.toHaveBeenCalled()
  })
  it('requires the server gate before revealing the profile editor', async () => {
    const send = open(false)
    await waitFor(() => expect(screen.getByTestId('route-path')).toHaveTextContent(/^\/profile$/))
    expect(send).not.toHaveBeenCalled()
  })
  it('waits for explicit verification before requesting any encrypted information', async () => {
    const send = open(true)
    const user = userEvent.setup()
    const code = await screen.findByLabelText(/Authenticator code/)
    expect(send).not.toHaveBeenCalled()
    await user.type(code, '123456')
    await user.click(screen.getByRole('button',{name:'Verify and choose person'}))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(send).toHaveBeenCalledOnce()
    expect(document.body.innerHTML).not.toContain('123456')
  })
})

describe('Family review pilot', () => {
  function familyPage(enabled: boolean, links = false, eligible = true) {
    const family = {
      listMyFamilyRequests: vi.fn().mockResolvedValueOnce({items: []}).mockResolvedValue({items: [{requestId: 'aace8eca-2608-4d99-88b5-20d450a27a03', kind: 'child', state: 'pending'}]}),
      submitFamilyRequest: vi.fn().mockResolvedValue({state: 'pending'}),
      listFamilyRequests: vi.fn(), reviewFamilyRequest: vi.fn(),
      searchFamily: vi.fn(), listFamilyLinks: vi.fn().mockResolvedValue({items: []}), changeFamilyLink: vi.fn(),
    }
    const account: AuthApi = {...signedInApi, family, getAuthCapabilities: async () => ({providers: [], registrationEnabled: false, familyReviewEnabled: enabled, familyLinksEnabled: links})}
    const operations = {getMyAccess: vi.fn().mockResolvedValue({memberDetailsEligible: eligible, responsibilities: []}), listMyResources: vi.fn().mockResolvedValue([])}
    render(<MemoryRouter initialEntries={['/family']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><NavigationProbe/><App/></AuthProvider></LocaleProvider></MemoryRouter>)
    return family
  }
  it('does not load the pilot without the server capability', async () => {
    const family = familyPage(false)
    await waitFor(() => expect(screen.getByTestId('route-path')).toHaveTextContent('/profile'))
    expect(family.listMyFamilyRequests).not.toHaveBeenCalled()
  })
  const linkId = 'aace8eca-2608-4d99-88b5-20d450a27a03'
  const rotated = 'bacd5dc1-2608-4d99-88b5-20d450a27a04'
  const invited = { linkId, state: 'invited', autoJoin: false, mutualAutoJoin: false, expiresAt: new Date(Date.now() + 900000).toISOString() }
  const linked = { linkId, state: 'linked', autoJoin: false, mutualAutoJoin: false, displayName: 'One' }
  it('keeps both family surfaces closed for an ineligible account', async () => {
    const family = familyPage(true, true, false)
    await waitFor(() => expect(screen.getByTestId('route-path')).toHaveTextContent('/profile'))
    expect(family.listMyFamilyRequests).not.toHaveBeenCalled()
    expect(family.listFamilyLinks).not.toHaveBeenCalled()
  })
  it('sends an in-account request privately and can withdraw it without disclosing a match', async () => {
    const family = familyPage(false, true)
    const user = userEvent.setup()
    family.changeFamilyLink.mockResolvedValue({ ok: true })
    await user.click(await screen.findByText('Invite family'))
    const input = await screen.findByLabelText(/Family member’s email/)
    family.listFamilyLinks.mockResolvedValueOnce({items:[{...invited,state:'waiting',outgoing:true,displayName:'f***@e***'}]})
    await user.type(input, 'family@example.invalid')
    await user.click(screen.getByText('Send invitation'))
    expect(await screen.findByText(/If the address matches/)).toBeVisible()
    expect(screen.queryByLabelText(/Family member’s email/)).toBeNull()
    expect(family.changeFamilyLink).toHaveBeenCalledWith({action:'invite_email',email:'family@example.invalid'},expect.any(AbortSignal))
    expect(family.listMyFamilyRequests).not.toHaveBeenCalled()
    expect(screen.getByText('f***@e***')).toBeVisible()
    expect(screen.getByText('Sent invitations · 1')).toBeVisible()
    await user.click(screen.getByText('Withdraw invitation'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button',{name:'Withdraw invitation'}))
    expect(await screen.findByText('Invitation withdrawn.')).toBeVisible()
    expect(family.changeFamilyLink).toHaveBeenLastCalledWith({action:'withdraw_sent',linkId},expect.any(AbortSignal))
  })
  it('discards expired invites without hiding other family links', async () => {
    const family = familyPage(false, true)
    const expiresAt = new Date(Date.now() - 1).toISOString()
    family.listFamilyLinks.mockResolvedValueOnce({ items: [{ ...invited, expiresAt }, { ...linked, linkId: rotated }] })
    expect(await screen.findByText(/An invitation expired/)).toBeVisible()
    expect(screen.getByText('One')).toBeVisible()
    expect(screen.queryByText('Cancel invitation')).toBeNull()
    expect(family.changeFamilyLink).not.toHaveBeenCalled()
  })
  it('requires the recipient to accept and never replays a lost acceptance', async () => {
    const family = familyPage(true, true)
    const user = userEvent.setup()
    family.listFamilyLinks.mockResolvedValueOnce({items:[{...invited,state:'confirm',displayName:'One'}]})
    family.changeFamilyLink.mockRejectedValueOnce({status:503})
    await user.click(await screen.findByText('Accept'))
    await user.click(await screen.findByText('Confirm link'))
    expect(await screen.findByText(/Result unknown/)).toBeVisible()
    await user.click(screen.getByText('Reload'))
    await screen.findByText('Invite family')
    expect(screen.getByText('Claim my record')).toBeVisible()
    expect(family.changeFamilyLink).toHaveBeenCalledExactlyOnceWith({action:'confirm',linkId},expect.any(AbortSignal))
  })
  it('shows multiple confirmed members without extra grouping switches and removes only the chosen link', async () => {
    const family = familyPage(false, true)
    const user = userEvent.setup()
    const other = {...linked,linkId:rotated,displayName:'Two'}
    family.listFamilyLinks.mockResolvedValueOnce({items:[other,linked]}).mockResolvedValueOnce({items:[other]})
    family.changeFamilyLink.mockResolvedValue({ok:true})
    const row = await screen.findByRole('region',{name:/One/})
    expect(screen.getByText(/join a group automatically/)).toBeVisible()
    expect(screen.queryByText('Allow automatic grouping')).toBeNull()
    await user.click(within(row).getByText('Manage'))
    await user.click(await screen.findByText('Unlink'))
    expect(family.changeFamilyLink).not.toHaveBeenCalled()
    await user.click(screen.getByText('Confirm unlinking'))
    expect(await screen.findByText('Two')).toBeVisible()
    expect(screen.queryByText('One')).toBeNull()
    expect(family.changeFamilyLink).toHaveBeenCalledExactlyOnceWith({action:'remove',linkId},expect.any(AbortSignal))
  })
  it('lets a member correct a denied claim without replaying the rejected application', async () => {
    const family = familyPage(true)
    family.submitFamilyRequest.mockRejectedValueOnce({status: 403})
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', {name: 'Claim my record'}))
    await user.type(screen.getByLabelText('Record reference'), 'c9a0863d-fea1-450f-9cf4-8706ac779abb')
    await user.click(screen.getByRole('button', {name: 'Confirm request'}))
    await user.click(await screen.findByRole('button', {name: 'Reload'}))
    await user.click(await screen.findByRole('button', {name: 'Claim my record'}))
    expect(screen.getByLabelText('Record reference')).toHaveValue('')
    expect(family.submitFamilyRequest).toHaveBeenCalledTimes(1)
  })
  it('checks the original UUID after a lost family reply, without making a second application', async () => {
    const family = familyPage(true)
    family.submitFamilyRequest.mockRejectedValueOnce(new Error('response lost'))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', {name: 'Elder'}))
    await user.click(screen.getByRole('button', {name: 'Confirm request'}))
    await user.click(await screen.findByRole('button', {name: 'Retry original request'}))
    expect(family.submitFamilyRequest.mock.calls[1][0]).toEqual(family.submitFamilyRequest.mock.calls[0][0])
    expect(await screen.findByText('Pending verification')).toBeVisible()
  })
  it('requires review before submitting a request and refreshes the pending list', async () => {
    const family = familyPage(true)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', {name: 'Child'}))
    expect(family.submitFamilyRequest).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', {name: 'Confirm request'}))
    expect(await screen.findByText('Pending verification')).toBeVisible()
    expect(family.submitFamilyRequest).toHaveBeenCalledExactlyOnceWith({action: 'apply', requestId: expect.stringMatching(/^[a-f0-9-]{36}$/), kind: 'child'}, expect.any(AbortSignal))
    expect(family.listFamilyRequests).not.toHaveBeenCalled()
  })
})

describe('My event registrations', () => {
  it('redirects bare bookmarks to the localized website without forwarding query data', async () => {
    const operations = { listMyResources: vi.fn().mockResolvedValue([]), queryMyRegistrations: vi.fn() }
    render(<MemoryRouter initialEntries={['/registrations?ignored=private']}><LocaleProvider><AuthProvider api={signedInApi} operationsApi={operations as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    const link = await screen.findByRole('link', { name: 'My event registrations' })
    expect(link.getAttribute('href')).toMatch(/\/en\/registrations#mine$/)
    expect(link.getAttribute('href')).not.toContain('private')
    expect(operations.queryMyRegistrations).not.toHaveBeenCalled()
  })
  it.each([[false, true], [true, false], [true, true]])('requires explicit pilot=%s and member access=%s before unlocking forms', async (flag, eligible) => {
    vi.stubEnv('VITE_REGISTRATION_PILOT', flag ? '1' : '0')
    try {
      const account: AuthApi = { ...signedInApi, memberTransportFetch: vi.fn(), getAuthCapabilities: async () => ({
        providers: [], registrationEnabled: false, memberProfileEditEnabled: true, memberDetailsEnabled: false,
      }) }
      const operations = {
        listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({ memberDetailsEligible: eligible, responsibilities: [] }),
        queryMyRegistrations: vi.fn().mockResolvedValue({ total: 0, intakeEnabled: false, rows: [] }),
        registrationForms: { listRegistrationForms: vi.fn() },
      }
      render(<MemoryRouter initialEntries={['/registrations#records']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
      expect(await screen.findByText('New registrations are closed.')).toBeVisible()
      if (flag && eligible) expect(await screen.findByRole('button', { name: 'Try a form' })).toBeVisible()
      else expect(screen.queryByText('Try a form')).toBeNull()
      expect(operations.registrationForms.listRegistrationForms).not.toHaveBeenCalled()
    } finally { vi.unstubAllEnvs() }
  })

  it.each([
    { self: true, details: true, eligible: true, mfa: true, intake: false, dev: true, expected: 'form' },
    { self: true, details: true, eligible: true, mfa: false, intake: false, dev: true, expected: 'setup' },
    { self: true, details: true, eligible: true, mfa: true, intake: true, dev: true, expected: 'hidden' },
    { self: true, details: true, eligible: true, mfa: true, intake: false, dev: false, expected: 'hidden' },
    { self: false, details: true, eligible: true, mfa: true, intake: false, dev: true, expected: 'hidden' },
    { self: true, details: false, eligible: true, mfa: true, intake: false, dev: true, expected: 'hidden' },
    { self: true, details: true, eligible: false, mfa: true, intake: false, dev: true, expected: 'hidden' },
  ])('gates self review with $self / $details / $eligible / $mfa / $intake / $dev', async ({ self, details, eligible, mfa, intake, dev, expected }) => {
    vi.stubEnv('VITE_REGISTRATION_PILOT', '1')
    vi.stubEnv('DEV', dev)
    try {
      const account: AuthApi = {
        ...signedInApi, me: async () => ({ id: 'u1', email: 'synthetic@example.test', mfa: { enabled: mfa } }),
        memberTransportFetch: vi.fn(async () => new Response()),
        getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false,
          memberProfileSelfEnabled: self, memberDetailsEnabled: details }),
      }
      const operations = {
        listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({ memberDetailsEligible: eligible, responsibilities: [] }),
        queryMyRegistrations: vi.fn().mockResolvedValue({ total: 0, intakeEnabled: intake, rows: [] }),
        registrationForms: { listRegistrationForms: vi.fn() },
      }
      render(<MemoryRouter initialEntries={['/registrations#records']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
      await waitFor(() => expect(operations.queryMyRegistrations).toHaveBeenCalled())
      if (details && eligible) await waitFor(() => expect(account.memberTransportFetch).toHaveBeenCalled())
      if (expected === 'form') expect(await screen.findByRole('button', { name: 'Try a form' })).toBeVisible()
      else expect(screen.queryByText('Try a form')).toBeNull()
      if (expected === 'setup') expect(await screen.findByText(/Set up an authenticator in Security/)).toBeVisible()
      else expect(screen.queryByText(/Set up an authenticator in Security/)).toBeNull()
      expect(operations.registrationForms.listRegistrationForms).not.toHaveBeenCalled()
    } finally { vi.unstubAllEnvs() }
  })

  it('keeps only the pending code step through membership and list refresh on app switch', async () => {
    vi.stubEnv('VITE_REGISTRATION_PILOT', '1')
    const hidden = vi.spyOn(document, 'hidden', 'get')
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
    const directory = vi.spyOn(MemberSubjectClient.prototype, 'registrationSubjects').mockResolvedValue([{subjectId:crypto.randomUUID(),kind:'self'}])
    const session = vi.spyOn(MemberSubjectClient.prototype, 'sameSession').mockResolvedValue(true)
    const consent = vi.spyOn(MemberSubjectClient.prototype, 'reviewRegistration')
    const change = (value: boolean) => {
      hidden.mockReturnValue(value)
      visibility.mockReturnValue(value ? 'hidden' : 'visible')
      fireEvent(document, new Event('visibilitychange'))
    }
    try {
      const account: AuthApi = {
        ...signedInApi, me: async () => ({ id: 'u1', email: 'synthetic@example.test', mfa: { enabled: true } }),
        memberTransportFetch: vi.fn(async () => new Response()),
        getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false,
          memberProfileSelfEnabled: true, memberDetailsEnabled: true }),
      }
      const end = '2099-01-01T00:00:00Z'
      const operations = {
        listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({ memberDetailsEligible: true, responsibilities: [] }),
        queryMyRegistrations: vi.fn().mockResolvedValue({ total: 0, intakeEnabled: false, rows: [] }),
        registrationForms: {listRegistrationForms: vi.fn().mockResolvedValue({rows:[{
          eventId:crypto.randomUUID(), endsAt:end, visibleUntil:end, submissionEnabled:false,
          form:{Pages:[{Title:'Sample event', Questions:[{Kind:'member', Individual:true, Field:'name'}]}]},
        }]})},
      }
      render(<MemoryRouter initialEntries={['/registrations#records']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><App /></AuthProvider></LocaleProvider></MemoryRouter>)
      fireEvent.click(await screen.findByText('Try a form'))
      const code = 'Authenticator code'
      expect(screen.queryByLabelText(code)).toBeNull()
      fireEvent.click(await screen.findByText('Find events'))
      fireEvent.click(await screen.findByText(/Sample event/))
      const agree = /I agree to check these fields/
      fireEvent.click(screen.getByLabelText(agree))
      fireEvent.change(screen.getByLabelText(code), {target:{value:'123'}})
      change(true)
      expect(screen.queryByLabelText(agree)).toBeNull()
      change(false)
      fireEvent(window, new Event('focus'))
      expect(await screen.findByLabelText(agree)).toBeChecked()
      expect(screen.getByLabelText(code)).toHaveValue('')
      expect(consent).not.toHaveBeenCalled()
      expect(directory).toHaveBeenCalledOnce()
      expect(session.mock.calls.length).toBeGreaterThan(1)
      expect(operations.queryMyRegistrations.mock.calls.length).toBeGreaterThan(1)
      change(true)
      operations.getMyAccess.mockResolvedValue({memberDetailsEligible:false, responsibilities:[]})
      change(false)
      await screen.findByText('New registrations are closed.')
      expect(screen.queryByLabelText(agree)).toBeNull()
      expect(screen.queryByText('Try a form')).toBeNull()
    } finally {
      hidden.mockRestore()
      visibility.mockRestore()
      directory.mockRestore()
      session.mockRestore()
      consent.mockRestore()
      vi.unstubAllEnvs()
    }
  })

  const row = {
    eventId: 'abcde123-0000-4000-8000-000000000001', entryId: '123abcde-0000-4000-8000-000000000002',
    entryVersion: 'abcde123-0000-4000-8000-000000000007', eventVersion: 'abcde123-0000-4000-8000-000000000008', state: 'confirmed', endsAt: '2032-01-01T00:00:00Z',
    subjects: ['00112233-0000-4000-8000-000000000003', '44556677-0000-4000-8000-000000000004'],
    labels: ['報名 BEEF0001', '報名 ACED0002'],
    groups: [{subjectId: '00112233-0000-4000-8000-000000000003', category: '回程', name: '接駁 A', details: '南門'}],
  }
  const passCode = 'abcde123-0000-4000-8000-000000000009'
  const zero = '00000000-0000-0000-0000-000000000000'
  const receipt = { entryId: row.entryId, state: 'cancel_pending', entryVersion: 'abcde123-0000-4000-8000-000000000010', full: true, late: false }
  function open(account: AuthApi = signedInApi) {
    const operations = {
      listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({ responsibilities: [] }),
      queryMyRegistrations: vi.fn().mockResolvedValue({ total: 1, intakeEnabled: false, rows: [row] }),
      myRegistrationPreferences: vi.fn(),
      myRegistrationCompanions: vi.fn(),
      issueMyRegistrationPass: vi.fn().mockResolvedValue({ code: passCode }),
      requestMyRegistrationCancellation: vi.fn().mockResolvedValue(receipt),
    }
    render(<MemoryRouter initialEntries={['/registrations#records']}><LocaleProvider><AuthProvider api={account} operationsApi={operations as never}><NavigationProbe /><App /></AuthProvider></LocaleProvider></MemoryRouter>)
    return operations
  }
  it('requires sign-in before reading', async () => {
    const ops = open(api)
    await waitFor(() => expect(screen.getByTestId('route-path')).toHaveTextContent('/login'))
    expect(ops.queryMyRegistrations).not.toHaveBeenCalled()
  })
  it('retains cancellation and check-in for an ordered annual party', async () => {
    const ops = open()
    ops.queryMyRegistrations.mockResolvedValue({ total: 1, rows: [{ ...row, labels: ['報名 123ABCDE · 1','報名 123ABCDE · 2'] }], intakeEnabled: false })
    expect(await screen.findByText('Request cancellation')).toBeVisible()
    expect(screen.getByText('Check-in code · 報名 123ABCDE · 2')).toBeVisible()
  })
  const companionButton = 'Companions and roommates · 報名 ACED0002'
  const invitation = 'ABCDEFGHIJKLMNOP'
  const unlinked = { enabled: true, joined: false, rows: [] }
  const linked = { ...unlinked, joined: true, revision: passCode }
  const invitationResult = { ...linked, code: invitation, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }
  function openCompanions() {
    const ops = open()
    ops.queryMyRegistrations.mockResolvedValue({ total: 1, intakeEnabled: false, preferencesEnabled: true, rows: [row] })
    return ops.myRegistrationCompanions
  }
  it('keeps companion actions hidden without the pilot or confirmed seats', async () => {
    const ops = open()
    await screen.findByText('Request cancellation')
    expect(screen.queryByText(companionButton)).toBeNull()
    ops.queryMyRegistrations.mockResolvedValue({ total: 1, intakeEnabled: false, preferencesEnabled: true, rows: [{ ...row, state: 'pending' }] })
    await userEvent.click(screen.getByText('Reload registrations'))
    await screen.findByText('Under review')
    expect(screen.queryByText(companionButton)).toBeNull()
    expect(ops.myRegistrationCompanions).not.toHaveBeenCalled()
  })
  it('lets family members leave this event without offering invitations in automatic groups', async () => {
    const member = openCompanions().mockResolvedValueOnce({ ...linked, automatic: true })
      .mockResolvedValueOnce({ ...unlinked, revision: row.entryVersion })
    const user = userEvent.setup()
    await user.click(await screen.findByText(companionButton))
    expect(await screen.findByText(/automatically grouped/)).toBeVisible()
    expect(screen.queryByText('Create invitation')).toBeNull()
    await user.click(screen.getByText('Leave group'))
    expect(screen.getByText(/prevents automatic rejoining/)).toBeVisible()
    await user.click(screen.getByText('Confirm leaving'))
    expect(await screen.findByText('Create invitation')).toBeVisible()
    expect(member.mock.calls[1][1]).toMatchObject({ action: 'leave', revision: passCode })
    expect(member).toHaveBeenCalledTimes(2)
  })
  it('issues and revokes a single-use invitation for the selected companion only', async () => {
    const member = openCompanions().mockResolvedValueOnce(unlinked).mockResolvedValueOnce(invitationResult)
      .mockResolvedValueOnce({ ...linked, revision: row.entryVersion })
    const user = userEvent.setup()
    await user.click(await screen.findByText(companionButton))
    const selection = { eventVersion: row.eventVersion, entryId: row.entryId, subjectId: row.subjects[1] }
    expect(member).toHaveBeenCalledExactlyOnceWith(row.eventId, { ...selection, action: 'query' }, expect.any(AbortSignal))
    await user.click(await screen.findByText('Create invitation'))
    expect(await screen.findByText(invitation)).toBeVisible()
    expect(member.mock.calls[1][1]).toEqual({ ...selection, action: 'invite' })
    expect(JSON.stringify([localStorage, sessionStorage, location.href])).not.toContain(invitation)
    await user.click(screen.getByText('Revoke invitation'))
    expect(member.mock.calls[2][1]).toEqual({ ...selection, action: 'revoke', revision: passCode })
    expect(await screen.findByText('Create invitation')).toBeVisible()
    expect(screen.queryByText(invitation)).toBeNull()
  })
  it('joins companions, shows mutual choices and clears them before leaving', async () => {
    const peer = { personId: 'cedabcde-0000-4000-8000-000000000009', label: '報名 CEDABCDE', selected: false, mutual: false }
    const group = { ...linked, rows: [peer] }
    const member = openCompanions().mockResolvedValueOnce(unlinked).mockResolvedValueOnce(group)
      .mockResolvedValueOnce({ ...group, revision: row.entryVersion, rows: [{ ...peer, selected: true, mutual: true }] })
      .mockResolvedValueOnce({ ...group, revision: receipt.entryVersion })
      .mockResolvedValueOnce({ ...unlinked, revision: row.eventVersion })
    const user = userEvent.setup()
    await user.click(await screen.findByText(companionButton))
    const code = await screen.findByLabelText('Invitation code')
    await user.type(code, 'bad0')
    expect(screen.getByText('Join group').closest('button')).toBeDisabled()
    await user.clear(code)
    await user.type(code, invitation.toLowerCase())
    await user.click(screen.getByText('Join group'))
    expect(member.mock.calls[1][1]).toMatchObject({ action: 'join', code: invitation })
    await user.click(await screen.findByText('Choose roommate · 報名 CEDABCDE'))
    expect(member.mock.calls[2][1]).toMatchObject({ action: 'choose', revision: passCode, personId: peer.personId })
    expect(await screen.findByText('Mutual choice')).toBeVisible()
    await user.click(screen.getByText('Clear choice'))
    expect(member.mock.calls[3][1]).toMatchObject({ action: 'clear', revision: row.entryVersion })
    await user.click(await screen.findByText('Leave group'))
    expect(member).toHaveBeenCalledTimes(4)
    await user.click(screen.getByText('Confirm leaving'))
    expect(member.mock.calls[4][1]).toMatchObject({ action: 'leave', revision: receipt.entryVersion })
    expect(await screen.findByLabelText('Invitation code')).toHaveValue('')
    expect(screen.queryByText(peer.label)).toBeNull()
  })
  it('clears an on-screen companion invitation when the authenticated owner changes', async () => {
    const operations = {
      listMyResources: vi.fn().mockResolvedValue([]), getMyAccess: vi.fn().mockResolvedValue({ responsibilities: [] }),
      queryMyRegistrations: vi.fn().mockResolvedValueOnce({ total: 1, intakeEnabled: false, preferencesEnabled: true, rows: [row] })
        .mockResolvedValue({ total: 0, intakeEnabled: false, rows: [] }),
      myRegistrationCompanions: vi.fn().mockResolvedValueOnce(unlinked).mockResolvedValueOnce(invitationResult),
    }
    let owner = 'first'
    const account = { ...signedInApi, me: async () => ({ ...await signedInApi.me(), id: owner }) }
    function SwitchAccount() {
      const auth = useAuth()
      return <button onClick={() => void auth.refreshProfile()}>Switch account</button>
    }
    render(<MemoryRouter initialEntries={['/registrations#records']}><LocaleProvider>
      <AuthProvider api={account} operationsApi={operations as never}><SwitchAccount /><App /></AuthProvider>
    </LocaleProvider></MemoryRouter>)
    const user = userEvent.setup()
    await user.click(await screen.findByText(companionButton))
    await user.click(await screen.findByText('Create invitation'))
    expect(await screen.findByText(invitation)).toBeVisible()
    owner = 'second'
    await user.click(screen.getByText('Switch account'))
    expect(await screen.findByText('No active registrations.')).toBeVisible()
    expect(screen.queryByText(invitation)).toBeNull()
    expect(screen.queryByText(companionButton)).toBeNull()
  })
  it('identifies rejected companion codes without retaining the submitted value', async () => {
    const member = openCompanions().mockResolvedValueOnce(unlinked).mockRejectedValueOnce({ status: 409 })
    const user = userEvent.setup()
    await user.click(await screen.findByText(companionButton))
    await user.type(await screen.findByLabelText('Invitation code'), invitation)
    await user.click(screen.getByText('Join group'))
    expect(await screen.findByText(/invitation is unavailable/)).toBeVisible()
    expect(screen.queryByDisplayValue(invitation)).toBeNull()
    expect(member).toHaveBeenCalledTimes(2)
  })
  it('drops a late companion code when leaving the page and does not replay writes', async () => {
    let resolve!: (result: typeof invitationResult) => void
    const member = openCompanions().mockResolvedValueOnce(unlinked).mockReturnValueOnce(new Promise(done => { resolve = done }))
    await userEvent.click(await screen.findByText(companionButton))
    await userEvent.click(await screen.findByText('Create invitation'))
    fireEvent(window, new PageTransitionEvent('pagehide'))
    expect(member.mock.calls[1][2].aborted).toBe(true)
    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }))
    await act(async () => resolve(invitationResult))
    expect(await screen.findByText(companionButton)).toBeVisible()
    expect(screen.queryByText(invitation)).toBeNull()
    expect(member).toHaveBeenCalledTimes(2)
  })
  it('hides unexpected secrets on companion queries and rejects an ambiguous write', async () => {
    const member = openCompanions().mockResolvedValueOnce(invitationResult).mockResolvedValueOnce(linked).mockResolvedValueOnce(linked)
    await userEvent.click(await screen.findByText(companionButton))
    expect(await screen.findByText('Cannot load registrations.')).toBeVisible()
    expect(screen.queryByText(invitation)).toBeNull()
    await userEvent.click(screen.getByText('Reload registrations'))
    await userEvent.click(await screen.findByText(companionButton))
    await userEvent.click(await screen.findByText('Create invitation'))
    expect(await screen.findByText(/Result unknown/)).toBeVisible()
    expect(member).toHaveBeenCalledTimes(3)
  })
  it('requires separate email consent, allows email-only opt-out and clears the inbox reminder on withdrawal', async () => {
    const ops = open()
    const user = userEvent.setup()
    ops.queryMyRegistrations.mockResolvedValue({ total: 1, intakeEnabled: false, preferencesEnabled: true, rows: [row] })
    const latestReminder = '2026-12-18T02:05:00Z'
    const base = { travel: false, reminders: true, latestReminder }
    ops.myRegistrationPreferences.mockResolvedValueOnce({ ...base, emailAvailable: true, revision: passCode })
      .mockResolvedValueOnce({ ...base, email: true, revision: row.entryVersion })
      .mockResolvedValueOnce({ ...base, revision: receipt.entryVersion })
      .mockResolvedValueOnce({ travel: false, reminders: false, revision: row.eventVersion })
    await user.click(await screen.findByText('Travel and reminders · 報名 ACED0002'))
    expect((await screen.findByText(/Latest inbox payment reminder/)).querySelector('time')).toHaveAttribute('datetime', latestReminder)
    await user.click(screen.getByText('Also allow email reminders'))
    await user.click(await screen.findByText('Stop email reminders only'))
    expect(await screen.findByText('Stop payment reminders')).toBeVisible()
    expect(screen.queryByText('Also allow email reminders')).toBeNull()
    await user.click(screen.getByText('Stop payment reminders'))
    expect(await screen.findByText('Allow payment reminders')).toBeVisible()
    expect(screen.queryByText(/Latest inbox payment reminder/)).toBeNull()
    const selection = { action: 'reminders', eventVersion: row.eventVersion, entryId: row.entryId, subjectId: row.subjects[1] }
    expect(ops.myRegistrationPreferences.mock.calls.slice(1).map(args => args[1])).toEqual([
      { ...selection, revision: passCode, allow: true, email: true },
      { ...selection, revision: row.entryVersion, allow: true, email: false },
      { ...selection, revision: receipt.entryVersion, allow: false },
    ])
  })
  it('binds a ticket change and reminder consent to the selected participant and latest revision', async () => {
    const ops = open()
    const user = userEvent.setup()
    ops.queryMyRegistrations.mockResolvedValue({ total: 1, intakeEnabled: false, preferencesEnabled: true, rows: [row] })
    const base = { travel: true, reminders: false, ticket: 'self' }
    ops.myRegistrationPreferences.mockResolvedValueOnce({ ...base, revision: passCode })
      .mockResolvedValueOnce({ ...base, revision: row.entryVersion, pending: 'group' })
      .mockResolvedValueOnce({ ...base, revision: receipt.entryVersion, pending: 'group', reminders: true })
      .mockRejectedValueOnce({ status: 409 })
    await user.click(await screen.findByText('Travel and reminders · 報名 ACED0002'))
    const selection = { eventVersion: row.eventVersion, entryId: row.entryId, subjectId: row.subjects[1] }
    expect(ops.myRegistrationPreferences).toHaveBeenCalledExactlyOnceWith(row.eventId, { ...selection, action: 'query' }, expect.any(AbortSignal))
    await user.click(await screen.findByText('Request group ticket'))
    expect(await screen.findByText('Under review · Group ticket')).toBeVisible()
    expect(screen.getByText('Current · Own ticket')).toBeVisible()
    expect(ops.myRegistrationPreferences.mock.calls[1][1]).toEqual({ ...selection, action: 'ticket', ticket: 'group', revision: passCode })
    await user.click(screen.getByText('Allow payment reminders'))
    expect(ops.myRegistrationPreferences.mock.calls[2][1]).toEqual({ ...selection, action: 'reminders', allow: true, revision: row.entryVersion })
    expect(await screen.findByText('Stop payment reminders')).toBeVisible()
    await user.click(screen.getByText('Withdraw ticket request'))
    expect(ops.myRegistrationPreferences.mock.calls[3][1]).toEqual({ ...selection, action: 'withdraw', revision: receipt.entryVersion })
    expect(await screen.findByText(/Registration changed/)).toBeVisible()
    expect(screen.queryByText(/Current ·/)).toBeNull()
  })
  it('keeps passes available with intake closed and confirms versioned cancellation', async () => {
    const ops = open()
    const user = userEvent.setup()
    expect(await screen.findByText('New registrations are closed.')).toBeVisible()
    expect(screen.getByText('報名 BEEF0001 · 回程 · 接駁 A')).toBeVisible()
    for (const id of [row.entryId, row.eventId, ...row.subjects]) expect(document.body.innerHTML).not.toContain(id)
    expect(screen.queryByText(/Travel and reminders/)).toBeNull()
    expect(ops.issueMyRegistrationPass).not.toHaveBeenCalled()
    await user.click(screen.getByText('Check-in code · 報名 ACED0002'))
    expect(await screen.findByText(passCode)).toBeVisible()
    const qr = screen.getByRole('img', { name: 'Check-in code · 報名 ACED0002' })
    expect(qr.tagName).toBe('svg')
    expect(qr.querySelector('image, use, [href]')).toBeNull()
    expect(ops.issueMyRegistrationPass).toHaveBeenCalledWith(row.eventId, {eventVersion: row.eventVersion, entryId: row.entryId, subjectId: row.subjects[1]}, expect.any(AbortSignal))
    await user.click(screen.getByText('Request cancellation'))
    expect(screen.queryByText(passCode)).toBeNull()
    expect(qr).not.toBeInTheDocument()
    expect(ops.requestMyRegistrationCancellation).not.toHaveBeenCalled()
    ops.queryMyRegistrations.mockResolvedValue({ total: 1, intakeEnabled: false, rows: [{ ...row, ...receipt }] })
    await user.click(screen.getByText('Submit request'))
    expect(await screen.findByText(/Cancellation under review/)).toBeVisible()
    expect(ops.requestMyRegistrationCancellation).toHaveBeenCalledExactlyOnceWith(row.eventId, row.entryId, { entryVersion: row.entryVersion, eventVersion: row.eventVersion, operationId: expect.any(String) }, expect.any(AbortSignal))
    expect(screen.queryByText('Request cancellation')).toBeNull()
    expect(screen.getByText('Check-in code · 報名 ACED0002')).toBeVisible()
  })
  it('clears revoked rows and retries only a read', async () => {
    const ops = open()
    const user = userEvent.setup()
    ops.issueMyRegistrationPass.mockRejectedValue({status:403})
    await user.click(await screen.findByText('Check-in code · 報名 BEEF0001'))
    expect(await screen.findByText(/Access denied/)).toBeVisible()
    expect(screen.queryByText('Request cancellation')).toBeNull()
    ops.queryMyRegistrations.mockRejectedValueOnce(new Error()).mockResolvedValue({ total: 0, intakeEnabled: true, rows: [] })
    await user.click(screen.getByText('Reload registrations'))
    expect(await screen.findByText('Cannot load registrations.')).toBeVisible()
    await user.click(screen.getByText('Reload registrations'))
    expect(await screen.findByText('No active registrations.')).toBeVisible()
    expect(ops.issueMyRegistrationPass).toHaveBeenCalledOnce()
  })

  it('ignores a late pass after pagehide and reads again on restoration', async () => {
    const ops = open()
    let resolve!: (value: { code: string }) => void
    const late = new Promise<{ code: string }>(done => { resolve = done })
    ops.issueMyRegistrationPass.mockReturnValue(late)
    await userEvent.click(await screen.findByText('Check-in code · 報名 BEEF0001'))
    fireEvent(window, new PageTransitionEvent('pagehide'))
    expect(ops.issueMyRegistrationPass.mock.calls[0][2].aborted).toBe(true)
    expect(screen.queryByText('Request cancellation')).toBeNull()
    ops.queryMyRegistrations.mockResolvedValue({ total: 1, intakeEnabled: false, rows: [{ ...row, state: 'pending' }] })
    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }))
    await act(async () => resolve({ code: passCode }))
    expect(await screen.findByText('Under review')).toBeVisible()
    expect(screen.queryByText(passCode)).toBeNull()
    expect(screen.queryByText('Check-in code · 報名 BEEF0001')).toBeNull()
  })

  it.each([409, 503])('rechecks without replay after cancellation failure %i', async status => {
    const ops = open()
    ops.requestMyRegistrationCancellation.mockRejectedValue({ status })
    const user = userEvent.setup()
    await user.click(await screen.findByText('Request cancellation'))
    await user.click(screen.getByText('Submit request'))
    expect(await screen.findByText(status === 409 ? /Registration changed/ : /Result unknown/)).toBeVisible()
    expect(screen.queryByText('Submit request')).toBeNull()
    await user.click(screen.getByText('Reload registrations'))
    expect(await screen.findByText('Request cancellation')).toBeVisible()
    expect(ops.requestMyRegistrationCancellation).toHaveBeenCalledOnce()
  })

  it('drops a stale pending response when the authenticated owner changes', async () => {
    const me = vi.fn().mockResolvedValue({id:'first', email:'first@example.test'})
    const ops = open({ ...signedInApi, me })
    await userEvent.click(await screen.findByText('Check-in code · 報名 BEEF0001'))
    expect(await screen.findByText(passCode)).toBeVisible()
    const qr = screen.getByRole('img', { name: 'Check-in code · 報名 BEEF0001' })
    me.mockResolvedValue({id:'second', email:'second@example.test'})
    ops.queryMyRegistrations.mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValue({ total: 0, rows: [], intakeEnabled: false })
    fireEvent(window, new Event('focus'))
    expect(await screen.findByText('No active registrations.')).toBeVisible()
    expect(qr).not.toBeInTheDocument()
    expect(ops.queryMyRegistrations.mock.calls[1][1].aborted).toBe(true)
    expect(screen.queryByText(passCode)).toBeNull()
    expect(screen.queryByText('Request cancellation')).toBeNull()
  })

  it('identifies simultaneous events and confirms the exact whole group before cancellation', async () => {
    const ops = open()
    const second = {
      ...row, eventId: 'df123abc-0000-4000-8000-000000000005', entryId: 'b1234ccd-0000-4000-8000-000000000006',
      labels: ['報名 00ACED00', '報名 0000BEEF'],
    }
    ops.requestMyRegistrationCancellation.mockResolvedValue({ ...receipt, entryId: second.entryId })
    ops.queryMyRegistrations.mockResolvedValue({ total: 2, rows: [row, second], intakeEnabled: false })
    const user = userEvent.setup()
    expect(await screen.findByText('Event code · ABCDE123')).toBeVisible()
    expect(screen.getByText('Event code · DF123ABC')).toBeVisible()
    await user.click(screen.getByText('Check-in code · 報名 0000BEEF'))
    expect(ops.issueMyRegistrationPass).toHaveBeenCalledWith(second.eventId, {eventVersion: second.eventVersion, entryId: second.entryId, subjectId: second.subjects[1]}, expect.any(AbortSignal))
    await user.click(screen.getAllByText('Request cancellation')[1])
    const confirmation = screen.getByRole('alert')
    for (const value of ['Event code · DF123ABC', 'Application code · B1234CCD', 'Participants · 2', ...second.labels]) {
      expect(confirmation).toHaveTextContent(value)
    }
    expect(confirmation).not.toHaveTextContent(row.labels[0])
    expect(ops.requestMyRegistrationCancellation).not.toHaveBeenCalled()
    await user.click(screen.getByText('Submit request'))
    expect(ops.requestMyRegistrationCancellation).toHaveBeenCalledWith(second.eventId, second.entryId, expect.objectContaining({entryVersion: second.entryVersion}), expect.any(AbortSignal))
  })

  it.each([
    {issue:'out of order', labels:['報名 123ABCDE · 2','報名 123ABCDE · 1']},
    {issue:'different entry', labels:['報名 FFFFFFFF · 1','報名 FFFFFFFF · 2']},
    {issue:'missing', labels:undefined},
    {issue:'incomplete', labels:[row.labels[0]]},
    {issue:'duplicate', labels:[row.labels[0], row.labels[0]]},
    {issue:'malformed', labels:['報名 abcdefgh', row.labels[1]]},
    {issue:'private', labels:row.subjects},
    {issue:'duplicate subjects', labels:row.labels, subjects:[row.subjects[0], row.subjects[0]]},
  ])('prevents both actions when labels are $issue', async ({labels, subjects = row.subjects}) => {
    const ops = open()
    ops.queryMyRegistrations.mockResolvedValue({ total: 1, rows: [{ ...row, labels, subjects }], intakeEnabled: false })
    expect(await screen.findByText('Confirmed')).toBeVisible()
    expect(screen.getByText(/contact staff/i)).toBeVisible()
    expect(screen.queryByText(/Check-in code|Request cancellation/)).toBeNull()
    for (const id of row.subjects) expect(document.body.innerHTML).not.toContain(id)
    expect(ops.issueMyRegistrationPass).not.toHaveBeenCalled()
    expect(ops.requestMyRegistrationCancellation).not.toHaveBeenCalled()
  })

  it.each(['not-a-pass', zero, passCode + 'x'])('rejects malformed or nil pass %# without showing a QR or text', async code => {
    const ops = open()
    ops.issueMyRegistrationPass.mockResolvedValue({ code })
    await userEvent.click(await screen.findByText('Check-in code · 報名 BEEF0001'))
    await waitFor(() => expect(screen.queryByText('Request cancellation')).toBeNull())
    expect(screen.queryByText(code)).toBeNull()
    expect(screen.queryByRole('img', {name: /Check-in code/})).toBeNull()
    expect(screen.getByText(/Result unknown/)).toBeVisible()
  })

  it.each([
    { entryVersion: row.entryVersion }, { entryVersion: zero }, { entryVersion: 'bad-version' },
    { entryVersion: undefined }, { full: undefined }, { late: undefined }, { full: 'false' }, { late: 1 },
    { entryId: row.eventId }, { state: 'confirmed' },
  ])('treats an invalid cancellation receipt %# as uncertain until manual reload', async change => {
    const ops = open()
    ops.requestMyRegistrationCancellation.mockResolvedValue({ ...receipt, ...change })
    await userEvent.click(await screen.findByText('Request cancellation'))
    await userEvent.click(screen.getByText('Submit request'))
    await waitFor(() => expect(screen.queryByText('Submit request')).toBeNull())
    expect(ops.queryMyRegistrations).toHaveBeenCalledOnce()
    expect(screen.getByText(/Result unknown/)).toBeVisible()
    expect(screen.queryByText(/Cancellation under review/)).toBeNull()
    await userEvent.click(screen.getByText('Reload registrations'))
    expect(await screen.findByText('Confirmed')).toBeVisible()
    expect(ops.requestMyRegistrationCancellation).toHaveBeenCalledOnce()
  })
})
