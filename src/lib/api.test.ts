import { describe, expect, it, vi } from 'vitest'

import { AccountApi } from './api'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('AccountApi', () => {
  it.each(['switch', 'sign out', 'abort'])('blocks pending family writes after a delayed CSRF response and %s', async reason => {
    let token: string | null = 'original'
    const controller = new AbortController()
    let release!: (response: Response) => void
    const csrf = new Promise<Response>(resolve => { release = resolve })
    const fetcher = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/csrf-token') ? csrf : jsonResponse({ ok: true }))
    const api = new AccountApi({ baseUrl: '/api/account/v1', getAccessToken: () => token, fetcher })
    const result = api.family.changeFamilyLink({ action: 'accept', code: 'ABCDEFGHIJKLMNOPQRST' }, controller.signal)
    const application = api.family.submitFamilyRequest({
      action: 'apply', kind: 'child', requestId: 'aace8eca-2608-4d99-88b5-20d450a27a03',
    }, controller.signal)
    expect(fetcher).toHaveBeenCalledTimes(1)
    if (reason === 'abort') controller.abort()
    else token = reason === 'switch' ? 'another' : null
    release(jsonResponse({ csrf_token: 'shared' }))
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    await expect(application).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it.each(['another', null])('does not send a profile edit if the session changes during CSRF lookup (%s)', async next => {
    let token: string | null = 'original'
    let release!: (response: Response) => void
    const csrf = new Promise<Response>(resolve => { release = resolve })
    const fetcher = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/csrf-token') ? csrf : jsonResponse({ ok: true }))
    const api = new AccountApi({ baseUrl: '/api/account/v1', getAccessToken: () => token, fetcher })
    const result = api.updateProfile({ nickname: 'Edited' })
    expect(fetcher).toHaveBeenCalledOnce()
    token = next
    release(jsonResponse({ csrf_token: 'shared' }))
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it.each([401, 403])('does not replay a rejected profile edit (%s)', async status => {
    const refresh = vi.fn().mockResolvedValue('renewed')
    const write = vi.fn(async () => jsonResponse({ error_code: 'ACC_CSRF_TOKEN_INVALID' }, status))
    const api = new AccountApi({
      baseUrl: '/api/account/v1', getAccessToken: () => 'original', refreshAfterUnauthorized: refresh,
      fetcher: async input => String(input).endsWith('/csrf-token')
        ? jsonResponse({ csrf_token: 'shared' }) : write(),
    })
    await expect(api.updateProfile({ nickname: 'Edited' })).rejects.toMatchObject({ status })
    expect(write).toHaveBeenCalledOnce()
    expect(refresh).toHaveBeenCalledTimes(status === 401 ? 1 : 0)
  })

  it('reads the non-rotating account session summary', async () => {
    const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher: async (input, init) => {
        calls.push({ input, init })
        return jsonResponse({ authenticated: false })
      },
    })

    await expect(api.getSession()).resolves.toEqual({ authenticated: false })
    expect(calls).toHaveLength(1)
    expect(String(calls[0]?.input)).toBe('/api/account/v1/session')
    expect(calls[0]?.init).toMatchObject({ method: 'GET', credentials: 'include', cache: 'no-store' })
  })

  it('issues a non-rotating access token without committing it', async () => {
    const setAccessToken = vi.fn()
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      setAccessToken,
      fetcher: async (input) => String(input).endsWith('/csrf-token')
        ? jsonResponse({ csrf_token: 'csrf-123' })
        : jsonResponse({ access_token: 'access-123', expires_in: 900 }),
    })

    await expect(api.issueAccessToken()).resolves.toBe('access-123')
    expect(setAccessToken).not.toHaveBeenCalled()
  })

  it('accepts the direct profile redirect contract', async () => {
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher: async (input) =>
        String(input).endsWith('/csrf-token')
          ? jsonResponse({ csrf_token: 'csrf-123' })
          : jsonResponse({
              access_token: 'access-token',
              redirect_type: 'profile',
              redirect_uri: '/profile',
            }),
    })

    const response = await api.login({ email: 'user@example.com', password: 'password' })

    expect(response.redirect_type).toBe('profile')
  })

  it('does not expose forced MFA setup token methods', () => {
    const api = new AccountApi({ baseUrl: '/api/account/v1' })

    expect(api).not.toHaveProperty('setupMfaWithToken')
    expect(api).not.toHaveProperty('verifyMfaSetupWithToken')
  })

  it('binds the default fetcher to globalThis', async () => {
    const originalFetch = globalThis.fetch
    const receivers: unknown[] = []

    globalThis.fetch = async function (this: unknown, input: RequestInfo | URL) {
      receivers.push(this)
      const url = String(input)

      if (url.endsWith('/csrf-token')) {
        return jsonResponse({ csrf_token: 'csrf-123' })
      }

      return jsonResponse({ access_token: 'access-123' })
    } as typeof fetch

    try {
      const api = new AccountApi({ baseUrl: '/api/account/v1' })
      await api.login({ email: 'admin@example.com', password: 'secret123' })
    } finally {
      globalThis.fetch = originalFetch
    }

    expect(receivers).toEqual([globalThis, globalThis])
  })

  it('attaches CSRF token on mutations', async () => {
    const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher: async (input, init) => {
        calls.push({ input, init })
        const url = String(input)

        if (url.endsWith('/csrf-token')) {
          return jsonResponse({ csrf_token: 'csrf-123' })
        }

        return jsonResponse({ access_token: 'access-123' })
      },
    })

    await api.login({ email: 'admin@example.com', password: 'secret123', turnstileToken: 'captcha-token' })

    expect(String(calls[0].input)).toBe('/api/account/v1/csrf-token')
    expect(String(calls[1].input)).toBe('/api/account/v1/login')
    expect(calls[1].init?.credentials).toBe('include')
    expect(calls[1].init?.headers).toMatchObject({
      'content-type': 'application/json',
      'x-csrf-token': 'csrf-123',
    })
    expect(calls[1].init?.body).toBe(JSON.stringify({
      email: 'admin@example.com', password: 'secret123', turnstile_token: 'captcha-token',
    }))
  })

	it('uses the current-device global logout endpoint', async () => {
		const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []
		const api = new AccountApi({
			baseUrl: '/api/account/v1',
			fetcher: async (input, init) => {
				calls.push({ input, init })
				if (String(input).endsWith('/csrf-token')) return jsonResponse({ csrf_token: 'csrf-123' })
				return jsonResponse({ message: 'Logged out successfully' })
			},
		})

		await api.logoutAll()

		expect(calls.map((call) => `${call.init?.method ?? 'GET'} ${String(call.input)}`)).toEqual([
			'GET /api/account/v1/csrf-token',
			'POST /api/account/v1/session/logout-all',
		])
	})

  it('refreshes once after a 401 and retries with the new access token', async () => {
    const seenAuth: Array<string | null> = []
    let accessToken = 'old-token'
    const refreshAfterUnauthorized = vi.fn(async (rejectedToken: string) => {
      expect(rejectedToken).toBe('old-token')
      return 'new-token'
    })
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      getAccessToken: () => accessToken,
      setAccessToken: (next) => {
        accessToken = next ?? ''
      },
      fetcher: async (input, init) => {
        const url = String(input)

        if (url.endsWith('/csrf-token')) {
          return jsonResponse({ csrf_token: 'csrf-123' })
        }

        seenAuth.push(new Headers(init?.headers).get('authorization'))
        if (seenAuth.length === 1) {
          return jsonResponse({ message: 'expired' }, 401)
        }

        return jsonResponse({ id: 'u1', email: 'admin@example.com' })
      },
      refreshAfterUnauthorized,
    })

    await expect(api.me()).resolves.toMatchObject({ id: 'u1', email: 'admin@example.com' })
    expect(seenAuth).toEqual(['Bearer old-token', 'Bearer new-token'])
    expect(accessToken).toBe('new-token')
    expect(refreshAfterUnauthorized).toHaveBeenCalledOnce()
  })

  it('does not refresh after a 403', async () => {
    const refreshAfterUnauthorized = vi.fn(async () => 'new-token')
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      getAccessToken: () => 'access-token',
      fetcher: async () => jsonResponse({ message: 'forbidden' }, 403),
      refreshAfterUnauthorized,
    })

    await expect(api.me()).rejects.toMatchObject({ status: 403 })
    expect(refreshAfterUnauthorized).not.toHaveBeenCalled()
  })

  it('does not restore a token when logout wins an in-flight 401 recovery', async () => {
    let accessToken = 'expired-token'
    let finishRefresh!: (response: Response) => void
    const refreshResponse = new Promise<Response>((resolve) => { finishRefresh = resolve })
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      getAccessToken: () => accessToken,
      setAccessToken: (next) => { accessToken = next ?? '' },
      fetcher: async (input) => {
        const url = String(input)
        if (url.endsWith('/csrf-token')) return jsonResponse({ csrf_token: 'csrf-123' })
        if (url.endsWith('/refresh')) return refreshResponse
        return jsonResponse({ message: 'expired' }, 401)
      },
    })

    const request = api.me()
    await Promise.resolve()
    accessToken = ''
    finishRefresh(jsonResponse({ access_token: 'late-token' }))

    await expect(request).rejects.toMatchObject({ status: 401 })
    expect(accessToken).toBe('')
  })

  it('retries every concurrent request after their shared refresh succeeds', async () => {
    let accessToken = 'expired-token'
    let refreshCalls = 0
    let resourceCalls = 0
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      getAccessToken: () => accessToken,
      setAccessToken: (next) => { accessToken = next ?? '' },
      fetcher: async (input, init) => {
        const url = String(input)
        if (url.endsWith('/csrf-token')) return jsonResponse({ csrf_token: 'csrf-123' })
        if (url.endsWith('/refresh')) {
          refreshCalls += 1
          return jsonResponse({ access_token: 'new-token' })
        }
        resourceCalls += 1
        return new Headers(init?.headers).get('authorization') === 'Bearer new-token'
          ? jsonResponse({ id: 'u1', email: 'admin@example.com' })
          : jsonResponse({ message: 'expired' }, 401)
      },
    })

    await expect(Promise.all([api.me(), api.me()])).resolves.toHaveLength(2)
    expect({ refreshCalls, resourceCalls, accessToken }).toEqual({
      refreshCalls: 1,
      resourceCalls: 4,
      accessToken: 'new-token',
    })
  })

  it('coalesces concurrent refresh requests without implicitly committing tokens', async () => {
    let csrfCalls = 0
    let refreshCalls = 0
    const tokens: Array<string | null> = []
    let releaseCsrf!: (response: Response) => void
    let releaseRefresh!: (response: Response) => void
    const csrfResponse = new Promise<Response>((resolve) => {
      releaseCsrf = resolve
    })
    const refreshResponse = new Promise<Response>((resolve) => {
      releaseRefresh = resolve
    })
    const fetcher = async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/csrf-token')) {
        csrfCalls += 1
        return csrfResponse
      }
      if (url.endsWith('/refresh')) {
        refreshCalls += 1
        return refreshResponse
      }
      return jsonResponse({ message: 'ok' })
    }
    const first = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher,
      setAccessToken: (token) => tokens.push(token),
    })
    const second = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher,
      setAccessToken: (token) => tokens.push(token),
    })

    const firstRequest = first.refreshAccessToken()
    const secondRequest = second.refreshAccessToken()

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(csrfCalls).toBe(1)
    releaseCsrf(jsonResponse({ csrf_token: 'csrf-shared' }))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(refreshCalls).toBe(1)
    releaseRefresh(jsonResponse({ access_token: 'new-token' }))
    await expect(Promise.all([firstRequest, secondRequest])).resolves.toEqual(['new-token', 'new-token'])
    expect(tokens).toEqual([])
  })

  it('retries a superseded refresh once and preserves other errors', async () => {
    let refreshCalls = 0
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher: async (input) => {
        if (String(input).endsWith('/csrf-token')) return jsonResponse({ csrf_token: 'csrf-123' })
        refreshCalls += 1
        return refreshCalls === 1
          ? jsonResponse({ error_code: 'ACC_AUTH_REFRESH_SUPERSEDED' }, 409)
          : jsonResponse({ access_token: 'new-token' })
      },
    })

    await expect(api.refreshAccessToken()).resolves.toBe('new-token')
    expect(refreshCalls).toBe(2)

    const unavailable = new AccountApi({
      baseUrl: '/api/account/unavailable',
      fetcher: async (input) => String(input).endsWith('/csrf-token')
        ? jsonResponse({ csrf_token: 'csrf-123' })
        : jsonResponse({ message: 'unavailable' }, 503),
    })
    await expect(unavailable.refreshAccessToken()).rejects.toMatchObject({ status: 503 })
  })

  it('refreshes an invalid CSRF token once', async () => {
    let csrfCalls = 0
    let mutationCalls = 0
    const api = new AccountApi({
      baseUrl: '/api/account/csrf-retry',
      fetcher: async (input) => {
        if (String(input).endsWith('/csrf-token')) {
          csrfCalls += 1
          return jsonResponse({ csrf_token: `csrf-${csrfCalls}` })
        }
        mutationCalls += 1
        return mutationCalls === 1
          ? jsonResponse({ error_code: 'ACC_CSRF_TOKEN_INVALID' }, 403)
          : jsonResponse({ message: 'ok' })
      },
    })

    await expect(api.forgotPassword('user@example.com')).resolves.toMatchObject({ message: 'ok' })
    expect({ csrfCalls, mutationCalls }).toEqual({ csrfCalls: 2, mutationCalls: 2 })
  })

  it('maps profile and security helpers to account-api endpoints', async () => {
    const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      getAccessToken: () => 'token',
      fetcher: async (input, init) => {
        calls.push({ input, init })
        if (String(input).endsWith('/csrf-token')) {
          return jsonResponse({ csrf_token: 'csrf-123' })
        }
        return jsonResponse({ ok: true })
      },
    })

    await api.updateProfile({ first_name: 'Ray', last_name: 'Self' })
    await api.uploadAvatar(new Blob(['jpeg'], { type: 'image/jpeg' }))
    await api.deleteAvatar()
    await api.changePassword({ old_password: 'oldSecret1', new_password: 'newSecret1' })
    await api.setupMfa()
    await api.disableMfa()
    await api.logoutDevice('device-1')
    await api.unlinkAccount('google')

    expect(calls.map((call) => `${call.init?.method ?? 'GET'} ${String(call.input)}`)).toEqual([
      'GET /api/account/v1/csrf-token',
      'PUT /api/account/v1/profile',
      'POST /api/account/v1/profile/avatar',
      'DELETE /api/account/v1/profile/avatar',
      'POST /api/account/v1/change-password',
      'POST /api/account/v1/mfa/setup',
      'POST /api/account/v1/mfa/disable',
      'DELETE /api/account/v1/devices/device-1',
      'DELETE /api/account/v1/linked-accounts/google',
    ])
  })

  it('maps email verification and password recovery helpers to account-api endpoints', async () => {
    const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher: async (input, init) => {
        calls.push({ input, init })
        if (String(input).endsWith('/csrf-token')) {
          return jsonResponse({ csrf_token: 'csrf-123' })
        }
        return jsonResponse({ message: 'ok' })
      },
    })

    await api.verifyEmail('verify-token')
    await api.forgotPassword('user@example.com')
    await api.resetPassword({ email: 'user@example.com', token: 'reset-token', new_password: 'Secret123!' })

    expect(calls.map((call) => `${call.init?.method ?? 'GET'} ${String(call.input)}`)).toEqual([
      'GET /api/account/v1/csrf-token',
      'POST /api/account/v1/verify-email',
      'POST /api/account/v1/forgot-password',
      'POST /api/account/v1/reset-password',
    ])
    expect(calls[1]?.init?.body).toBe(JSON.stringify({ token: 'verify-token' }))
  })

  it('starts an authenticated linked-account authorization', async () => {
    const calls: string[] = []
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      getAccessToken: () => 'access-token',
      fetcher: async (input, init) => {
        calls.push(`${init?.method ?? 'GET'} ${String(input)}`)
        if (String(input).endsWith('/csrf-token')) {
          return jsonResponse({ csrf_token: 'csrf-123' })
        }
        return jsonResponse({ authorization_url: 'https://provider.example/google' })
      },
    })

    await expect(api.startLinkedAccountAuthorization('google')).resolves.toEqual({
      authorization_url: 'https://provider.example/google',
    })
    expect(calls).toContain('POST /api/account/v1/linked-accounts/google/authorize')
  })

  it('uses the native LINE intent endpoints without legacy token routes', async () => {
    const calls: Array<{ input: string; init?: RequestInit }> = []
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      getAccessToken: () => 'access-token',
      fetcher: async (input, init) => {
        calls.push({ input: String(input), init })
        if (String(input).endsWith('/csrf-token')) return jsonResponse({ csrf_token: 'csrf-123' })
        if (String(input).endsWith('/prepare')) {
          return jsonResponse({
            return_url: 'https://line.me/R/oaMessage/%40hhc_official/?HHC_ACCOUNT_LINK_V1%3Aopaque',
          })
        }
        return jsonResponse({
          line_account_name: 'HHC Official LINE',
          view_nonce: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
          expires_at: '2026-08-08T10:10:00Z',
        })
      },
    })

    await api.exchangeLineLinkIntent('fragment-bearer')
    await api.getLineLinkIntent()
    await api.prepareLineLinkIntent('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')
    await api.cancelLineLinkIntent('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')
    await api.restartLineLinkIntent('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')

    const exchange = calls.find(({ input }) => input.endsWith('/line/link-intents/exchange'))
    expect(exchange?.init?.method).toBe('POST')
    expect(exchange?.init?.body).toBe(JSON.stringify({ token: 'fragment-bearer' }))
    expect(new Headers(exchange?.init?.headers).has('authorization')).toBe(false)
    const inspect = calls.find(({ input }) => input.endsWith('/line/link-intent'))
    expect(inspect?.init?.method).toBe('GET')
    expect(new Headers(inspect?.init?.headers).has('authorization')).toBe(false)
    const prepare = calls.find(({ input }) => input.endsWith('/line/link-intent/prepare'))
    expect(prepare?.init?.method).toBe('POST')
    expect(prepare?.init?.body).toBe(JSON.stringify({
      view_nonce: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    }))
    expect(new Headers(prepare?.init?.headers).get('authorization')).toBe('Bearer access-token')
    expect(new Headers(prepare?.init?.headers).get('x-csrf-token')).toBe('csrf-123')
    const cancel = calls.find(({ input }) => input.endsWith('/line/link-intent/cancel'))
    expect(cancel?.init?.method).toBe('POST')
    expect(cancel?.init?.cache).toBe('no-store')
    expect(cancel?.init?.credentials).toBe('include')
    expect(cancel?.init?.body).toBe(JSON.stringify({ view_nonce: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }))
    expect(new Headers(cancel?.init?.headers).has('authorization')).toBe(false)
    expect(new Headers(cancel?.init?.headers).get('x-csrf-token')).toBe('csrf-123')
    const restart = calls.find(({ input }) => input.endsWith('/line/link-intent/restart'))
    expect(restart?.init?.method).toBe('POST')
    expect(restart?.init?.credentials).toBe('include')
    expect(restart?.init?.body).toBe(JSON.stringify({ view_nonce: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }))
    expect(new Headers(restart?.init?.headers).has('authorization')).toBe(false)
    expect(new Headers(restart?.init?.headers).get('x-csrf-token')).toBe('csrf-123')
    expect('getLineBinding' in api).toBe(false)
    expect('confirmLineBinding' in api).toBe(false)
  })

  it('keeps the rollback request and response fields compatible', async () => {
    const bodies: Array<BodyInit | null | undefined> = []
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher: async (input, init) => {
        if (String(input).endsWith('/csrf-token')) return jsonResponse({ csrf_token: 'csrf-123' })
        bodies.push(init?.body)
        return jsonResponse({
          redirect_url: 'https://access.line.me/dialog/bot/accountLink?linkToken=token&nonce=nonce',
        })
      },
    })

    await expect(api.prepareLineLinkIntent(undefined)).resolves.toEqual({
      redirect_url: 'https://access.line.me/dialog/bot/accountLink?linkToken=token&nonce=nonce',
    })
    expect(bodies).toEqual([JSON.stringify({})])
  })

  it('builds direct and client-authorized social login URLs', () => {
    const api = new AccountApi({ baseUrl: '/api/account/v1' })

    expect(api.getSocialLoginUrl('google')).toBe('/api/account/v1/oauth2/google/login')
    expect(api.getSocialLoginUrl('google', 'req-123')).toBe(
      '/api/account/v1/oauth2/google/login?auth_request_id=req-123',
    )
  })

  it('calls authorization lifecycle and verification resend endpoints', async () => {
    const calls: Array<{ input: string; init?: RequestInit }> = []
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher: async (input, init) => {
        calls.push({ input: String(input), init })
        if (String(input).endsWith('/csrf-token')) return jsonResponse({ csrf_token: 'csrf-123' })
        if (String(input).endsWith('/status')) return jsonResponse({
          status: 'active', client_id: 'www-web', client_name: 'HHC Website', expires_at: '2026-09-15T12:00:00Z',
        })
        return jsonResponse({ message: 'accepted' }, 202)
      },
    })

    await expect(api.getAuthRequestStatus('request-id')).resolves.toMatchObject({ status: 'active', client_name: 'HHC Website' })
    await api.resendVerificationEmail('user@example.com', 'turnstile')

    expect(calls.filter(({ input }) => input.endsWith('/oauth/request/status'))[0]?.init?.body).toBe(JSON.stringify({ auth_request_id: 'request-id' }))
    expect(calls.filter(({ input }) => input.endsWith('/verification-email/resend'))[0]?.init?.body).toBe(JSON.stringify({
      email: 'user@example.com', turnstile_token: 'turnstile',
    }))
  })

  it('lists OAuth providers enabled by the API', async () => {
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher: async () => jsonResponse({ providers: ['google', 'line'] }),
    })

    await expect(api.getOAuthProviders()).resolves.toEqual(['google', 'line'])
  })

  it('reads public registration capability', async () => {
	const api = new AccountApi({
	  baseUrl: '/api/account/v1',
	  fetcher: async () => jsonResponse({ providers: ['google'], registration_enabled: true, nickname_write_enabled: true }),
	})

	await expect(api.getAuthCapabilities()).resolves.toEqual({
	  providers: ['google'],
	  registrationEnabled: true,
	  nicknameWriteEnabled: true,
      familyReviewEnabled: false,
      familyLinksEnabled: false,
      memberProfileEditEnabled: false,
      memberProfileSelfEnabled: false,
      memberPassportPhotoEnabled: false,
      memberDetailsEnabled: false,
      emailCorrectionEnabled: false,
	})
  })

  it('requires an explicit photo capability and the same-origin private transport', async () => {
    for (const enabled of [true, false, 'true']) {
      const api = new AccountApi({
        baseUrl: '/api/account/v1',
        fetcher: async () => jsonResponse({ member_passport_photo_enabled: enabled, member_profile_self_enabled: enabled }),
      })
      await expect(api.getAuthCapabilities()).resolves.toMatchObject({
        memberPassportPhotoEnabled: enabled === true, memberProfileEditEnabled: false, memberProfileSelfEnabled: enabled === true,
      })
    }
    const fetcher = vi.fn()
    const remote = new AccountApi({ baseUrl: 'https://example.invalid/api/account/v1', fetcher })
    await expect(remote.memberTransportFetch('/member-profile/passport-photo', { method: 'POST' })).rejects.toThrow()
    await expect(remote.memberTransportFetch('/member-profile/sections', { method: 'PUT' })).rejects.toThrow()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each(['switch', 'sign out', 'abort', 'section switch'])('blocks private requests after a delayed CSRF lookup and %s', async reason => {
    let token: string | null = 'session-one'
    const controller = new AbortController()
    let release!: (response: Response) => void
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { release = resolve }))
    const api = new AccountApi({ baseUrl: '/api/account/v1', getAccessToken: () => token, fetcher })
    const request = reason === 'section switch'
      ? api.memberTransportFetch('/member-profile/sections', { method: 'PUT', signal: controller.signal })
      : api.memberTransportFetch('/member-profile/passport-photo', { method: 'POST', signal: controller.signal })
    if (reason === 'abort') controller.abort()
    else token = reason === 'sign out' ? null : 'session-two'
    release(jsonResponse({ csrf_token: 'synthetic' }))
    await expect(request).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['/member-profile/passport-photo', 'POST'],
    ['/member-profile/sections', 'POST'],
    ['/member-profile/sections', 'PUT'],
    ['/member-details', 'PUT'],
    ['/member-details', 'DELETE'],
  ] as const)('preserves the origin without page details, redirects or replay for %s %s', async (path, method) => {
    const fetcher = vi.fn().mockResolvedValueOnce(jsonResponse({ csrf_token: 'synthetic' })).mockResolvedValueOnce(new Response(null, { status: 401 }))
    const api = new AccountApi({ baseUrl: '/api/account/v1', fetcher })
    await api.memberTransportFetch(path, { method })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher).toHaveBeenLastCalledWith('/api/account/v1' + path, expect.objectContaining({
      credentials: 'include', cache: 'no-store', mode: 'same-origin', redirect: 'error', referrerPolicy: 'strict-origin',
    }))
  })

  it('limits family changes to same-origin requests with no referring page details', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(jsonResponse({ csrf_token: 'synthetic' })).mockResolvedValueOnce(jsonResponse({ ok: true }))
    const api = new AccountApi({ baseUrl: '/api/account/v1', fetcher, getAccessToken: () => 'synthetic' })
    await api.family.changeFamilyLink({ action: 'withdraw_email' })
    expect(fetcher).toHaveBeenLastCalledWith('/api/account/v1/me/family/links', expect.objectContaining({
      mode: 'same-origin', redirect: 'error', referrerPolicy: 'strict-origin',
    }))
  })

  it('opens family links independently and only for a literal true capability', async () => {
    for (const enabled of [true, false, 'true']) {
      const api = new AccountApi({
        baseUrl: '/api/account/v1',
        fetcher: async () => jsonResponse({ family_links_enabled: enabled }),
      })
      await expect(api.getAuthCapabilities()).resolves.toMatchObject({
        familyLinksEnabled: enabled === true, familyReviewEnabled: false,
      })
    }
  })

  it('maps policy capabilities and acceptance endpoints', async () => {
    const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher: async (input, init) => {
        calls.push({ input, init })
        const url = String(input)
        if (url.endsWith('/csrf-token')) return jsonResponse({ csrf_token: 'csrf-123' })
        if (url.endsWith('/oauth-providers')) return jsonResponse({
          providers: ['google'],
          registration_enabled: true,
          policy: { enforced: true, terms_version: 'terms-v1', privacy_notice_version: 'privacy-v1' },
        })
        if (url.endsWith('/status')) return jsonResponse({
          provider: 'google', masked_email: 'u***@example.com',
          email_verification_required: false, link_confirmation_required: false,
        })
        return jsonResponse({ policy_acceptance_required: true, policy_token: 'next-token', terms_version: 'terms-v1', privacy_notice_version: 'privacy-v1' }, 202)
      },
    })
    const policy = { accepted: true as const, terms_version: 'terms-v1', privacy_notice_version: 'privacy-v1', locale: 'en' }

    await expect(api.getAuthCapabilities()).resolves.toMatchObject({
      policy: { enforced: true, terms_version: 'terms-v1', privacy_notice_version: 'privacy-v1' },
    })
    await expect(api.getOAuthOnboardingStatus('onboarding-token')).resolves.toMatchObject({
      email_verification_required: false,
    })
    await expect(api.confirmPolicyAcceptance('policy-token', policy)).resolves.toMatchObject({
      policy_token: 'next-token',
    })

    expect(calls.at(-1)?.init?.body).toBe(JSON.stringify({ token: 'policy-token', policy }))
  })

  it('preserves stale policy replacement data on API errors', async () => {
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher: async (input) => String(input).endsWith('/csrf-token')
        ? jsonResponse({ csrf_token: 'csrf-123' })
        : jsonResponse({
            error_code: 'ACC_POLICY_VERSION_CHANGED', message: 'changed', policy_token: 'replacement',
            terms_version: 'terms-v2', privacy_notice_version: 'privacy-v2',
          }, 409),
    })

    await expect(api.confirmPolicyAcceptance('old', {
      accepted: true, terms_version: 'terms-v1', privacy_notice_version: 'privacy-v1', locale: 'en',
    })).rejects.toMatchObject({
      code: 'ACC_POLICY_VERSION_CHANGED',
      data: { policy_token: 'replacement', terms_version: 'terms-v2', privacy_notice_version: 'privacy-v2' },
    })
  })

  it('runs the social onboarding API sequence', async () => {
	const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []
	const api = new AccountApi({
	  baseUrl: '/api/account/v1',
	  fetcher: async (input, init) => {
		calls.push({ input, init })
		if (String(input).endsWith('/csrf-token')) return jsonResponse({ csrf_token: 'csrf-123' })
		if (String(input).endsWith('/verify')) return jsonResponse({ provider: 'line', masked_email: 'u***@example.com', existing_account: true, requires_link_confirmation: true })
		return jsonResponse({ success: true, redirect_type: 'profile' })
	  },
	})

	await api.sendOAuthOnboardingCode('token', 'user@example.com')
	await expect(api.verifyOAuthOnboardingCode('token', '123456')).resolves.toMatchObject({ existing_account: true })
	await api.completeOAuthOnboarding('token', true)

	expect(calls.map((call) => String(call.input))).toEqual([
	  '/api/account/v1/csrf-token',
	  '/api/account/v1/oauth/onboarding/email',
	  '/api/account/v1/oauth/onboarding/verify',
	  '/api/account/v1/oauth/onboarding/confirm',
	])
  })

  it('confirms OAuth account links with CSRF-protected POST', async () => {
    const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []
    const api = new AccountApi({
      baseUrl: '/api/account/v1',
      fetcher: async (input, init) => {
        calls.push({ input, init })
        if (String(input).endsWith('/csrf-token')) {
          return jsonResponse({ csrf_token: 'csrf-123' })
        }
        return jsonResponse({ message: 'linked' })
      },
    })

    await api.confirmOAuthLink('link-token')

    expect(calls.map((call) => `${call.init?.method ?? 'GET'} ${String(call.input)}`)).toEqual([
      'GET /api/account/v1/csrf-token',
      'POST /api/account/v1/oauth/confirm-link',
    ])
    expect(calls[1]?.init?.body).toBe(JSON.stringify({ token: 'link-token' }))
  })

  it('coalesces concurrent csrf token requests across clients with the same base URL', async () => {
    const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []
    let csrfCalls = 0
    let releaseCsrf!: (response: Response) => void
    const csrfResponse = new Promise<Response>((resolve) => {
      releaseCsrf = resolve
    })
    const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ input, init })
      if (String(input).endsWith('/csrf-token')) {
        csrfCalls += 1
        return csrfResponse
      }
      return jsonResponse({ message: 'ok' })
    }
    const first = new AccountApi({ baseUrl: '/api/account/v1', fetcher })
    const second = new AccountApi({ baseUrl: '/api/account/v1', fetcher })

    const firstRequest = first.forgotPassword('first@example.com')
    const secondRequest = second.forgotPassword('second@example.com')

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(csrfCalls).toBe(1)
    releaseCsrf(jsonResponse({ csrf_token: 'csrf-shared' }))
    await Promise.all([firstRequest, secondRequest])

    expect(calls.filter((call) => String(call.input).endsWith('/csrf-token'))).toHaveLength(1)
    expect(calls.filter((call) => String(call.input).endsWith('/forgot-password'))).toHaveLength(2)
    expect(calls.slice(-2).every((call) => new Headers(call.init?.headers).get('x-csrf-token') === 'csrf-shared')).toBe(true)
  })
})

it('does not replay member write envelopes on authorization or CSRF failure', async () => {
 const refresh = vi.fn(async () => 'new-token')
 const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/csrf-token') ? jsonResponse({ csrf_token: 'csrf' }) : jsonResponse({ error_code: 'ACC_CSRF_TOKEN_INVALID' }, 403))
 const api = new AccountApi({ baseUrl: '/api/account/v1', fetcher, getAccessToken: () => 'token', refreshAfterUnauthorized: refresh })
 const response = await api.memberTransportFetch('/member-details', { method: 'PUT', body: 'synthetic-envelope', headers: { 'Content-Type': 'application/jose' } })
 expect(response.status).toBe(403)
 expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/member-details'))).toHaveLength(1)
 expect(refresh).not.toHaveBeenCalled()
})
it('does not overwrite a new account token during member bootstrap recovery', async () => {
 let token = 'old-token'
 const setToken = vi.fn((next: string | null) => { token = next ?? '' })
 const refresh = vi.fn(async () => { token = 'another-account-token'; return 'old-account-refreshed' })
 const fetcher = vi.fn(async () => jsonResponse({}, 401))
 const api = new AccountApi({ baseUrl: '/api/account/v1', fetcher, getAccessToken: () => token, setAccessToken: setToken, refreshAfterUnauthorized: refresh })
 await api.memberTransportFetch('/member-details/transport-key', { method: 'GET' })
 expect(token).toBe('another-account-token'); expect(setToken).not.toHaveBeenCalled(); expect(fetcher).toHaveBeenCalledOnce()
})

it('fetches a fresh CSRF token on the next user action without replaying the rejected envelope', async () => {
 let csrfCalls = 0
 const wires: string[] = []
 const tokens: string[] = []
 const api = new AccountApi({ baseUrl: '/api/account/v1', fetcher: async (input, init) => {
  if (String(input).endsWith('/csrf-token')) return jsonResponse({ csrf_token: `csrf-${++csrfCalls}` })
  wires.push(String(init?.body)); tokens.push(new Headers(init?.headers).get('X-CSRF-Token')!)
  return jsonResponse({ error_code: 'ACC_CSRF_TOKEN_INVALID' }, 403)
 } })
 await api.memberTransportFetch('/member-details', { method: 'PUT', body: 'first-envelope' })
 expect(wires).toEqual(['first-envelope'])
 await api.memberTransportFetch('/member-details', { method: 'PUT', body: 'fresh-envelope' })
 expect(wires).toEqual(['first-envelope', 'fresh-envelope']); expect(tokens).toEqual(['csrf-1', 'csrf-2'])
})

it.each([
  { status: 'subscribed' },
  { status: 'pending', handoffState: 'pending' },
  { status: 'unsubscribed', handoffState: 'completed' },
  { status: 'not_subscribed', handoffState: 'needs-renewal' },
  { status: 'unsubscribed', handoffState: 'superseded' },
])('decodes legacy and ordered newsletter preferences %j', async preference => {
  const api = new AccountApi({ baseUrl: '/api/account/v1', fetcher: async () => jsonResponse(preference) })
  await expect(api.getNewsletterPreference()).resolves.toEqual(preference)
})

it.each([{ status: 'unknown' }, { status: 'subscribed', handoffState: 'unknown' }, { status: ['subscribed'] }])('rejects unknown newsletter state %j', async preference => {
  const api = new AccountApi({ baseUrl: '/api/account/v1', fetcher: async () => jsonResponse(preference) })
  await expect(api.getNewsletterPreference()).rejects.toThrow('Invalid newsletter preference')
})

it('accepts202 durable pending without replaying an uncertain consent write', async () => {
  const puts = vi.fn().mockResolvedValueOnce(jsonResponse({ status: 'pending', handoffState: 'pending' }, 202)).mockRejectedValueOnce(new TypeError('network interrupted'))
  const api = new AccountApi({ baseUrl: '/api/account/v1', fetcher: async input => String(input).endsWith('/csrf-token') ? jsonResponse({ csrf_token: 'fixture' }) : puts() })
  await expect(api.updateNewsletterPreference(true)).resolves.toEqual({ status: 'pending', handoffState: 'pending' })
  await expect(api.updateNewsletterPreference(false)).rejects.toThrow('network interrupted')
  expect(puts).toHaveBeenCalledTimes(2)
})
