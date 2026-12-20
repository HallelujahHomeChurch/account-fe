import { MemoryRouter } from 'react-router-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { AuthProvider, type AuthApi } from '../auth/auth-context'
import { DevicesCard } from '../components/DevicesCard'
import { LocaleProvider } from '../i18n/locale-context'

function deviceApi(overrides: Partial<AuthApi> = {}): AuthApi {
  return {
    login: async () => ({ access_token: 'token' }),
    refreshAccessToken: async () => 'token',
    me: async () => ({ id: 'u1', email: 'ray@example.com' }),
    logout: async () => ({}),
    ...overrides,
  }
}

describe('DevicesCard', () => {
  it.each([
    ['ja', 'デバイス', '認識済みのデバイスはまだありません。'],
    ['ko', '기기', '아직 확인된 기기가 없어요.'],
  ])('renders device state in %s', async (locale, heading, empty) => {
    document.cookie = `hhc_locale=${locale}; Path=/`
    render(<MemoryRouter><LocaleProvider><AuthProvider api={deviceApi({ listDevices: async () => [] })}><DevicesCard /></AuthProvider></LocaleProvider></MemoryRouter>)

    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
    expect(await screen.findByText(empty)).toBeInTheDocument()
  })

  it('shows a load error without also claiming that there are no devices', async () => {
    render(
      <MemoryRouter>
        <AuthProvider api={deviceApi({ listDevices: async () => { throw new Error('offline') } })}>
          <DevicesCard />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load devices')
    expect(screen.queryByText('No recognized devices yet.')).not.toBeInTheDocument()
  })

  it('separates the current device from other device rows', async () => {
    render(
      <MemoryRouter>
        <AuthProvider
          api={deviceApi({
            listDevices: async () => [
              {
                id: 'old',
                display_name: 'Old iPhone',
                device_type: 'mobile',
                browser: 'Safari',
                os: 'iOS',
                ip_address: '203.0.113.20',
                first_seen_at: '2026-07-01T00:00:00Z',
                last_login_at: '2026-07-02T00:00:00Z',
                last_active_at: '2026-07-03T00:00:00Z',
                is_current: false,
                is_signed_in: false,
              },
              {
                id: 'remote',
                display_name: 'Work Mac',
                device_type: 'desktop',
                browser: 'Chrome',
                os: 'macOS',
                ip_address: '203.0.113.30',
                first_seen_at: '2026-07-01T00:00:00Z',
                last_login_at: '2026-07-10T00:00:00Z',
                last_active_at: '2026-07-11T00:00:00Z',
                is_current: false,
                is_signed_in: true,
              },
              {
                id: 'current',
                display_name: 'This Mac',
                device_type: 'desktop',
                browser: 'Chrome',
                os: 'macOS',
                ip_address: '203.0.113.10',
                first_seen_at: '2026-07-01T00:00:00Z',
                last_login_at: '2026-07-11T00:00:00Z',
                last_active_at: '2026-07-12T00:00:00Z',
                is_current: true,
                is_signed_in: true,
              },
            ],
          })}
        >
          <DevicesCard />
        </AuthProvider>
      </MemoryRouter>,
    )

    const rows = await screen.findAllByText(/This Mac|Work Mac|Old iPhone/)
    expect(rows.map((row) => row.textContent)).toEqual(['This Mac', 'Work Mac', 'Old iPhone'])
    expect(screen.getByRole('heading', { name: 'Current device' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Other devices' })).toBeInTheDocument()
    expect(screen.getByText('Signed out')).toBeInTheDocument()
    expect(document.querySelectorAll('.device-icon')).toHaveLength(3)
    expect(document.querySelectorAll('.device-management-row')).toHaveLength(3)
    expect(screen.getAllByText('Last active')).toHaveLength(3)
    expect(screen.getAllByText('Last sign-in')).toHaveLength(3)
    expect(screen.getAllByText('IP address')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: /sign out of this mac/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /sign out of work mac/i })).toBeInTheDocument()
  })

  it('does not repeat the generated browser and operating system name', async () => {
    render(
      <MemoryRouter>
        <AuthProvider
          api={deviceApi({
            listDevices: async () => [{
              id: 'current',
              display_name: 'Chrome on macOS',
              device_type: 'desktop',
              browser: 'Chrome',
              os: 'macOS',
              ip_address: '203.0.113.10',
              first_seen_at: '2026-07-01T00:00:00Z',
              last_login_at: '2026-07-11T00:00:00Z',
              last_active_at: '2026-07-12T00:00:00Z',
              is_current: true,
              is_signed_in: true,
            }],
          })}
        >
          <DevicesCard />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Chrome · Mac')).toBeInTheDocument()
    expect(screen.getByText('macOS')).toBeInTheDocument()
    expect(screen.queryByText('Chrome on macOS')).not.toBeInTheDocument()
  })

  it('presents verbose operating system names without using them as the device heading', async () => {
    render(
      <MemoryRouter>
        <AuthProvider
          api={deviceApi({
            listDevices: async () => [{
              id: 'iphone',
              display_name: 'Chrome on CPU iPhone OS 26_5_2 like Mac OS X',
              device_type: 'mobile',
              browser: 'Chrome',
              os: 'CPU iPhone OS 26_5_2 like Mac OS X',
              ip_address: '203.0.113.10',
              first_seen_at: '2026-07-01T00:00:00Z',
              last_login_at: '2026-07-11T00:00:00Z',
              last_active_at: '2026-07-12T00:00:00Z',
              is_current: false,
              is_signed_in: true,
            }],
          })}
        >
          <DevicesCard />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Chrome · iPhone')).toBeInTheDocument()
    expect(screen.getByText('iOS 26.5.2')).toBeInTheDocument()
    expect(screen.queryByText('Chrome · CPU iPhone OS 26_5_2 like Mac OS X')).not.toBeInTheDocument()
  })

  it('distinguishes similar devices through confirmation and restores focus after reordering', async () => {
    const user = userEvent.setup()
    const calls: string[] = []
    const prefix = 'StudioNotebook'.repeat(4)
    const device = {
      device_type: 'desktop', browser: 'Chrome', os: 'macOS', ip_address: '',
      first_seen_at: '', last_login_at: '', last_active_at: '2026-07-03T00:00:00Z',
      is_current: false, is_signed_in: true,
    }
    const api = deviceApi({
      listDevices: async () => [
        { ...device, id: 'first', display_name: prefix + '-09' },
        { ...device, id: 'second', display_name: prefix + '-10' },
        { ...device, id: 'third', display_name: '', browser: '', os: 'Android' },
        { ...device, id: 'fourth', display_name: '', browser: '', os: '' },
      ].map(item => ({...item, is_signed_in: !calls.includes(item.id)})),
      logoutDevice: async id => { calls.push(id) },
    })
    const view = <MemoryRouter><AuthProvider api={api}><DevicesCard /></AuthProvider></MemoryRouter>
    const { unmount } = render(view)
    const first = await screen.findByRole('button', { name: 'Sign out of ' + prefix + '-09' })
    expect(screen.getByRole('button', { name: 'Sign out of Android' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out of Unnamed device' })).toBeInTheDocument()
    expect(screen.queryByText('Last sign-in')).not.toBeInTheDocument()
    expect(screen.queryByText('IP address')).not.toBeInTheDocument()
    await user.click(first)
    const dialog = screen.getByRole('alertdialog', { name: 'Sign out of ' + prefix + '-09?' })
    await user.click(within(dialog).getByRole('button', {name: 'Cancel'}))
    expect(calls).toEqual([])
    await waitFor(() => expect(first).toHaveFocus())

    await user.click(first)
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(calls).toEqual(['first'])
    await waitFor(() => expect(screen.getByRole('group', { name: prefix + '-09' })).toHaveFocus())
    expect(screen.getByRole('button', { name: 'Sign out of ' + prefix + '-10' })).toBeEnabled()
    unmount()
    render(view)
    expect(await screen.findByText('Signed out')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign out of ' + prefix + '-09' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out of ' + prefix + '-10' })).toBeEnabled()
  })

  it('revokes a remote device and keeps its activity row', async () => {
    const calls: string[] = []
    render(
      <MemoryRouter>
        <AuthProvider
          api={deviceApi({
            listDevices: async () => [{
              id: 'remote',
              display_name: 'Personal Mac',
              device_type: 'desktop',
              browser: 'Chrome',
              os: 'macOS',
              ip_address: '203.0.113.10',
              first_seen_at: '2026-07-01T00:00:00Z',
              last_login_at: '2026-07-11T00:00:00Z',
              last_active_at: '2026-07-12T00:00:00Z',
              is_current: false,
              is_signed_in: true,
            }],
            logoutDevice: async (id) => { calls.push(id) },
          })}
        >
          <DevicesCard />
        </AuthProvider>
      </MemoryRouter>,
    )

    await userEvent.click(await screen.findByRole('button', { name: /sign out of personal mac/i }))
    expect(screen.getByRole('alertdialog', { name: 'Sign out of Personal Mac?' })).toBeInTheDocument()
    expect(screen.getByText('This device will need to sign in again to use your HHC account.')).toBeInTheDocument()
    expect(calls).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: /^sign out$/i }))
    expect(calls).toEqual(['remote'])
    expect(screen.getByText('Personal Mac')).toBeInTheDocument()
    expect(screen.getByText('Signed out')).toBeInTheDocument()
  })

  it('does not expose a row-level sign-out action for the current device', async () => {
    render(
      <MemoryRouter>
        <AuthProvider
          api={deviceApi({
            listDevices: async () => [{
              id: 'current',
              display_name: 'This Mac',
              device_type: 'desktop',
              browser: 'Chrome',
              os: 'macOS',
              ip_address: '203.0.113.10',
              first_seen_at: '2026-07-01T00:00:00Z',
              last_login_at: '2026-07-11T00:00:00Z',
              last_active_at: '2026-07-12T00:00:00Z',
              is_current: true,
              is_signed_in: true,
            }],
            logoutDevice: async () => { throw new Error('current device must use account menu logout') },
          })}
        >
          <DevicesCard />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByText('This Mac')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /sign out of this mac/i })).not.toBeInTheDocument()
  })
})

it('exposes logout failures after closing confirmation and preserves the signed-in device for retry', async () => {
 render(<MemoryRouter><AuthProvider api={deviceApi({listDevices: async () => [{id:'remote',display_name:'Remote Mac',device_type:'desktop',browser:'Chrome',os:'macOS',ip_address:'203.0.113.10',first_seen_at:'2026-07-01T00:00:00Z',last_login_at:'2026-07-11T00:00:00Z',last_active_at:'2026-07-12T00:00:00Z',is_current:false,is_signed_in:true}],logoutDevice: async () => {throw new Error('offline')}})}><DevicesCard/></AuthProvider></MemoryRouter>);
 await userEvent.click(await screen.findByRole('button',{name:/sign out of remote mac/i}));
 await userEvent.click(screen.getByRole('button',{name:/^sign out$/i}));
 await waitFor(()=>expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
 expect(screen.getByRole('alert')).toHaveTextContent('Unable to sign out this device');
 expect(screen.getByRole('button',{name:/sign out of remote mac/i})).toBeEnabled();
 expect(screen.queryByText('Signed out')).not.toBeInTheDocument();
});
