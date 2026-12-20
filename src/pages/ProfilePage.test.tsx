import type { ComponentProps, ReactNode } from 'react'
import { ToastProvider } from '@hallelujahhomechurch/ui'
import { MemoryRouter } from 'react-router-dom'
import { act, fireEvent, render as renderView, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { AuthProvider, useAuth, type AuthApi } from '../auth/auth-context'
import { LocaleProvider } from '../i18n/locale-context'
import { ApiError } from '../lib/api'
import { ThemeProvider } from '../theme/theme-context'
import { ProfilePage as Profile } from './ProfilePage'
import { useAuthCapabilitiesState } from '../auth/use-auth-capabilities'
import { emailCorrectionMessages } from '../features/email-correction/messages'

function ProfilePage(props: Omit<ComponentProps<typeof Profile>, 'capabilities'>) {
  const { capabilities } = useAuthCapabilitiesState()
  return <Profile {...props} capabilities={capabilities} />
}

vi.mock('react-easy-crop', () => ({
  default: () => <div data-testid="avatar-cropper" />,
}))

function render(ui: ReactNode) { return renderView(<ToastProvider dismissLabel="Dismiss">{ui}</ToastProvider>) }

const initialProfile = { id: 'u1', email: 'ray@example.com', first_name: 'Ray' }

function nameEditorApi(overrides: Partial<AuthApi>): AuthApi {
  return {
    login: async () => ({ access_token: 'token' }),
    refreshAccessToken: async () => 'token',
    me: async () => initialProfile,
    logout: async () => ({}),
    updateProfile: async () => ({}),
    ...overrides,
  }
}

describe('ProfilePage', () => {
  it.each([
    ['ja', 'プロフィール', 'メールアドレス確認済み'],
    ['ko', '개인 정보', '이메일 인증 완료'],
  ])('renders authenticated profile in %s', async (locale, heading, verified) => {
    document.cookie = `hhc_locale=${locale}; Path=/`
    const api: AuthApi = {
      login: async () => ({ access_token: 'token' }), refreshAccessToken: async () => 'token',
      me: async () => ({ id: 'u1', email: 'ray@example.com', first_name: 'Ray', is_email_verified: true }),
      logout: async () => ({}),
    }
    render(<MemoryRouter><LocaleProvider><AuthProvider api={api}><ProfilePage /></AuthProvider></LocaleProvider></MemoryRouter>)

    expect(await screen.findByRole('heading', { name: heading, level: 1 })).toBeInTheDocument()
    expect(screen.getByText(verified)).toBeInTheDocument()
  })

  it('uses the shared hhc_locale cookie for localized profile labels', async () => {
    document.cookie = 'hhc_locale=zh-Hant; Path=/'
    const api: AuthApi = {
      login: async () => ({ access_token: 'token' }),
      refreshAccessToken: async () => 'token',
      me: async () => ({
        id: 'u1',
        email: 'ray@example.com',
        first_name: 'Ray',
        last_name: 'Self',
        avatar_url: '',
        is_email_verified: true,
      }),
      logout: async () => ({}),
    }

    render(
      <MemoryRouter>
        <LocaleProvider>
          <AuthProvider api={api}>
            <ProfilePage />
          </AuthProvider>
        </LocaleProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: '個人化' })).toBeInTheDocument()
    expect(screen.getByText('Email 已驗證')).toBeInTheDocument()
    expect(screen.queryByLabelText('名字')).not.toBeInTheDocument()
  })

  it('keeps system-only account state out of the profile page', async () => {
    const api: AuthApi = {
      login: async () => ({ access_token: 'token' }),
      refreshAccessToken: async () => 'token',
      me: async () => ({
        id: 'u1',
        email: 'ray@example.com',
        first_name: 'Ray',
        last_name: 'Self',
        avatar_url: '',
        roles: ['account.admin'],
        permissions: ['*'],
        is_email_verified: true,
        is_active: true,
      }),
      logout: async () => ({}),
    }

    render(
      <MemoryRouter>
        <AuthProvider api={api}>
          <ProfilePage />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: /personal info/i })).toBeInTheDocument()
    expect(screen.queryByText(/account state/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/roles/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/active/i)).not.toBeInTheDocument()
  })

  it('retains the complete email and verification state when switching language', async () => {
    const email = 'long.address.with.a.distinctive.suffix.0042@example.test'
    const api = nameEditorApi({ me: async () => ({ ...initialProfile, email, is_email_verified: true }) })
    render(<MemoryRouter><LocaleProvider><AuthProvider api={api}><ProfilePage /></AuthProvider></LocaleProvider></MemoryRouter>)

    expect(await screen.findByText(email)).toBeInTheDocument()
    expect(screen.getByText('Email verified')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /language/i }))
    await userEvent.click(screen.getByRole('option', { name: '繁體中文' }))
    expect(await screen.findByText('Email 已驗證')).toBeInTheDocument()
    expect(screen.getByText(email)).toBeInTheDocument()
  })

  it('stores an explicit appearance preference in the shared theme cookie', async () => {
    const api: AuthApi = {
      login: async () => ({ access_token: 'token' }),
      refreshAccessToken: async () => 'token',
      me: async () => ({
        id: 'u1',
        email: 'ray@example.com',
        first_name: 'Ray',
        last_name: 'Self',
        avatar_url: '',
        is_email_verified: true,
      }),
      logout: async () => ({}),
    }

    render(
      <MemoryRouter>
        <LocaleProvider>
          <ThemeProvider>
            <AuthProvider api={api}>
              <ProfilePage />
            </AuthProvider>
          </ThemeProvider>
        </LocaleProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Appearance')).toBeInTheDocument()
    const dark = screen.getByRole('button', { name: 'Dark' })
    const light = screen.getByRole('button', { name: 'Light' })
    await userEvent.click(dark)

    expect(document.cookie).toContain('hhc_theme=dark')
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(dark).toHaveAttribute('aria-pressed', 'true')
    expect(light).toHaveAttribute('aria-pressed', 'false')
    expect(dark.querySelector('.lucide-check')).toHaveAttribute('aria-hidden', 'true')

    await userEvent.click(light)
    expect(dark).toHaveAttribute('aria-pressed', 'false')
    expect(light).toHaveAttribute('aria-pressed', 'true')
    expect(light.querySelector('.lucide-check')).toHaveAttribute('aria-hidden', 'true')
    expect(dark.querySelector('.lucide-check')).toBeNull()
  })

  it('updates nickname without sending the legacy avatar URL', async () => {
    let updateBody: unknown
    const api: AuthApi = {
      getAuthCapabilities: async () => ({ providers: [], registrationEnabled: true, nicknameWriteEnabled: true }),
      login: async () => ({ access_token: 'token' }),
      refreshAccessToken: async () => 'token',
      me: async () => ({
        id: 'u1',
        email: 'ray@example.com',
        nickname: 'Ray Self',
        first_name: 'Ray',
        last_name: 'Self',
        avatar_url: 'https://cdn.example.com/ray.png',
        roles: ['account.admin'],
        is_email_verified: true,
        is_active: true,
      }),
      logout: async () => ({}),
      updateProfile: async (body) => {
        updateBody = body
        return { message: 'Profile updated successfully' }
      },
    }

    render(
      <MemoryRouter>
        <AuthProvider api={api}>
          <ProfilePage />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ray Self')).toBeInTheDocument()
    expect(screen.queryByLabelText('Avatar URL')).not.toBeInTheDocument()

    const opener = screen.getByRole('button', { name: /edit nickname/i })
    await userEvent.click(opener)

    const firstName = await screen.findByLabelText('Nickname')
    await userEvent.clear(firstName)
    await userEvent.type(firstName, 'Raymond')
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }))

    expect(updateBody).toEqual({
      nickname: 'Raymond',
    })
    const saved = await screen.findByText('Saved')
    expect(saved.closest('.hhc-toast--success')).toBeInTheDocument()
    expect(saved.closest('.account-document')).toBeNull()
    expect(screen.queryByText('Profile updated.')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('blocks repeated submits and editing while a name write is pending', async () => {
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    const updateProfile = vi.fn(async () => { await pending; return {} })
    const api = nameEditorApi({ updateProfile })
    render(<MemoryRouter><AuthProvider api={api}><ProfilePage /></AuthProvider></MemoryRouter>)

    await userEvent.click(await screen.findByRole('button', { name: 'Edit name' }))
    const input = screen.getByLabelText('First name')
    await userEvent.type(input, 'mond')
    const form = input.closest('form')!
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(screen.getByRole('button', { name: 'Saving' })).toBeDisabled()
    expect(input).toHaveAttribute('readonly')
    expect(updateProfile).toHaveBeenCalledTimes(1)
    expect(updateProfile).toHaveBeenCalledWith({ first_name: 'Raymond', last_name: '' }, expect.any(AbortSignal))
    await act(async () => finish())
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  it.each([new TypeError('network'), new SyntaxError('invalid JSON')])('only reads after a lost write response %s', async error => {
    const updateProfile = vi.fn().mockRejectedValue(error)
    render(<MemoryRouter><AuthProvider api={nameEditorApi({ updateProfile })}><ProfilePage /></AuthProvider></MemoryRouter>)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit name' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm/)
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(updateProfile).toHaveBeenCalledOnce()
    expect(screen.queryByText('Saved')).toBeNull()
  })

  it.each(['write', 'read'])('releases the dialog after a stalled %s and only permits a read', async phase => {
    const updateProfile = vi.fn<NonNullable<AuthApi['updateProfile']>>()
      .mockImplementation(async () => phase === 'write' ? new Promise<never>(() => {}) : {})
    const me = vi.fn<AuthApi['me']>().mockResolvedValueOnce(initialProfile)
    if (phase === 'read') me.mockReturnValueOnce(new Promise<never>(() => {}))
    me.mockResolvedValue(initialProfile)
    render(<MemoryRouter><AuthProvider api={nameEditorApi({ updateProfile, me })}><ProfilePage /></AuthProvider></MemoryRouter>)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit name' }))
    vi.useFakeTimers()
    try {
      fireEvent.submit(screen.getByLabelText('First name').closest('form')!)
      await act(async () => vi.advanceTimersByTimeAsync(30_001))
      const signal = phase === 'write' ? updateProfile.mock.calls[0][1] : me.mock.calls[1][0]
      expect(signal?.aborted).toBe(true)
      expect(screen.getByRole('alert')).toHaveTextContent(phase === 'read' ? /Saved, but/ : /could not confirm/)
      expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(updateProfile).toHaveBeenCalledOnce()
    expect(!!screen.queryByText('Saved')).toBe(phase === 'read')
  })

  it('only reloads after a successful write and failed read, even after reopening', async () => {
    const updateProfile = vi.fn(async () => ({}))
    const me = vi.fn<AuthApi['me']>()
      .mockResolvedValueOnce(initialProfile)
      .mockRejectedValueOnce(new Error('private details'))
      .mockResolvedValueOnce({ ...initialProfile, first_name: 'Raymond' })
    const api = nameEditorApi({ updateProfile, me })
    render(<MemoryRouter><AuthProvider api={api}><ProfilePage /></AuthProvider></MemoryRouter>)

    await userEvent.click(await screen.findByRole('button', { name: 'Edit name' }))
    await userEvent.type(screen.getByLabelText('First name'), 'mond')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Saved, but the latest profile could not be loaded.')
    expect(alert.closest('[role="dialog"]')).toBeInTheDocument()
    expect(screen.queryByText('Saved')).toBeNull()
    expect(screen.queryByText('private details')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('button', { name: 'Edit name' }))
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(await screen.findByText('Raymond')).toBeInTheDocument()
    expect(screen.getByText('Saved')).toBeInTheDocument()
    expect(me).toHaveBeenCalledTimes(3)
    expect(updateProfile).toHaveBeenCalledTimes(1)
  })

  it('ignores a late write after switching accounts', async () => {
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    const me = vi.fn<AuthApi['me']>()
      .mockResolvedValueOnce(initialProfile)
      .mockResolvedValue({ id: 'u2', email: 'other@example.com', first_name: 'Other' })
    const api = nameEditorApi({ me, updateProfile: async () => { await pending; return {} } })
    function SwitchAccount() {
      const auth = useAuth()
      return <button onClick={() => void auth.completeLogin(async () => ({ access_token: 'other' }))}>Switch</button>
    }
    render(<MemoryRouter><AuthProvider api={api}><SwitchAccount /><ProfilePage /></AuthProvider></MemoryRouter>)

    await userEvent.click(await screen.findByRole('button', { name: 'Edit name' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    fireEvent.click(screen.getByText('Switch'))
    expect(await screen.findByText('Other')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => finish())
    expect(me).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Saved')).toBeNull()
  })

  it('does not show late readback feedback after leaving the page', async () => {
    let finish!: (profile: typeof initialProfile) => void
    const pending = new Promise<typeof initialProfile>(resolve => { finish = resolve })
    const me = vi.fn<AuthApi['me']>().mockResolvedValueOnce(initialProfile).mockReturnValueOnce(pending)
    const api = nameEditorApi({ me })
    const view = render(<MemoryRouter><AuthProvider api={api}><ProfilePage /></AuthProvider></MemoryRouter>)

    await userEvent.click(await screen.findByRole('button', { name: 'Edit name' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(me).toHaveBeenCalledTimes(2)
    view.rerender(<ToastProvider dismissLabel="Dismiss"><MemoryRouter><AuthProvider api={api}><div /></AuthProvider></MemoryRouter></ToastProvider>)
    await act(async () => finish(initialProfile))
    expect(screen.queryByText('Saved')).toBeNull()
  })

  it('keeps profile update errors inside the open dialog', async () => {
    const api: AuthApi = {
      login: async () => ({ access_token: 'token' }),
      refreshAccessToken: async () => 'token',
      me: async () => ({ id: 'u1', email: 'ray@example.com', first_name: 'Ray' }),
      logout: async () => ({}),
      updateProfile: async () => { throw new ApiError(500, 'database host and query leaked') },
    }

    render(
      <MemoryRouter>
        <AuthProvider api={api}>
          <ProfilePage />
        </AuthProvider>
      </MemoryRouter>,
    )

    await userEvent.click(await screen.findByRole('button', { name: /edit name/i }))
    await userEvent.type(screen.getByLabelText('First name'), 'mond')
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }))
    expect(screen.getByLabelText('First name')).toHaveValue('Raymond')
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
    expect(screen.queryByText('Saved')).toBeNull()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Unable to update your profile. Try again.')
    expect(alert).not.toHaveTextContent('database host and query leaked')
    expect(alert.closest('[role="dialog"]')).toBeInTheDocument()
  })

  it('does not expose avatar API errors', async () => {
    const api: AuthApi = {
      login: async () => ({ access_token: 'token' }),
      refreshAccessToken: async () => 'token',
      me: async () => ({
        id: 'u1',
        email: 'ray@example.com',
        avatar_source: 'custom',
        avatar_status: 'ready',
      }),
      logout: async () => ({}),
      deleteAvatar: async () => { throw new ApiError(500, 'blob account secret leaked') },
    }

    render(
      <MemoryRouter>
        <AuthProvider api={api}>
          <ProfilePage />
        </AuthProvider>
      </MemoryRouter>,
    )

    await userEvent.click(await screen.findByRole('button', { name: /change profile picture/i }))
    await userEvent.click(screen.getByRole('button', { name: /remove photo/i }))

    expect(await screen.findByText('Unable to update your profile picture. Try again.')).toBeInTheDocument()
    expect(screen.queryByText('blob account secret leaked')).not.toBeInTheDocument()
  })

  it('opens avatar management and removes the current custom avatar', async () => {
    let removed = false
    const api: AuthApi = {
      login: async () => ({ access_token: 'token' }),
      refreshAccessToken: async () => 'token',
      me: async () => ({
        id: 'u1',
        email: 'ray@example.com',
        first_name: 'Ray',
        last_name: 'Self',
        avatar_url: 'https://www.alive.org.tw/api/assets/public/avatar-1',
        avatar_source: 'custom',
        avatar_status: 'ready',
      }),
      logout: async () => ({}),
      deleteAvatar: async () => {
        removed = true
      },
    }

    render(
      <MemoryRouter>
        <AuthProvider api={api}>
          <ProfilePage />
        </AuthProvider>
      </MemoryRouter>,
    )

    await userEvent.click(await screen.findByRole('button', { name: /change profile picture/i }))
    expect(await screen.findByRole('heading', { name: /profile picture/i })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /remove photo/i }))

    expect(removed).toBe(true)
  })

  it('keeps provider avatars and shows asynchronous processing state', async () => {
    const api: AuthApi = {
      login: async () => ({ access_token: 'token' }),
      refreshAccessToken: async () => 'token',
      me: async () => ({
        id: 'u1',
        email: 'ray@example.com',
        avatar_url: 'https://provider.example/avatar.jpg',
        avatar_source: 'provider',
        avatar_status: 'processing',
      }),
      logout: async () => ({}),
    }

    render(
      <MemoryRouter>
        <AuthProvider api={api}>
          <ProfilePage />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Checking the new photo...')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /change profile picture/i }))
    expect(screen.queryByRole('button', { name: /remove photo/i })).not.toBeInTheDocument()
  })

  it('validates selected avatar files before opening the cropper', async () => {
    const api: AuthApi = {
      login: async () => ({ access_token: 'token' }),
      refreshAccessToken: async () => 'token',
      me: async () => ({ id: 'u1', email: 'ray@example.com', first_name: 'Ray' }),
      logout: async () => ({}),
    }

    render(
      <MemoryRouter>
        <AuthProvider api={api}>
          <ProfilePage />
        </AuthProvider>
      </MemoryRouter>,
    )

    await userEvent.click(await screen.findByRole('button', { name: /change profile picture/i }))
    const input = screen.getByLabelText(/choose photo/i)
    await userEvent.upload(
      input,
      new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'avatar.jpg', { type: 'image/jpeg' }),
    )

    expect(await screen.findByText(/jpeg, png, or webp/i)).toBeInTheDocument()
    expect(screen.queryByTestId('avatar-cropper')).not.toBeInTheDocument()
  })
})


it.each([false, true])('places email notifications last with member details available: %s', async memberDetailsAvailable => {
  document.cookie = 'hhc_locale=en; Path=/'
  const getAuthCapabilities = vi.fn(async () => ({ providers: [], registrationEnabled: false, emailCorrectionEnabled: true }))
  const api: AuthApi = {
    login: async () => ({ access_token: 'token' }), refreshAccessToken: async () => 'token',
    me: async () => ({ id: 'u1', email: 'member@example.test', is_email_verified: true }), logout: async () => ({}),
    getAuthCapabilities, getNewsletterPreference: async () => ({ status: 'not_subscribed' }),
  }
  render(<MemoryRouter><LocaleProvider><AuthProvider api={api}><ProfilePage memberDetailsAvailable={memberDetailsAvailable} /></AuthProvider></LocaleProvider></MemoryRouter>)
  await screen.findByRole('switch', { name: 'Email notifications' })
  expect(getAuthCapabilities).toHaveBeenCalled()
  expect(screen.queryByRole('link', { name: emailCorrectionMessages.en.requestEmailChange })).not.toBeInTheDocument()
  const row = document.querySelector('#email-notifications')!
  expect(row.parentElement?.lastElementChild).toBe(row)
})
