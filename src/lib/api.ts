import { memberCsrfFailure, type PrivateTransportPath } from './member-details'
import {
  AccountSessionError,
  createAccountDataRequestsClient,
  createAccountFamilyClient,
  type FamilyLinkInput,
  type FamilyInput,
  createAccountLegalClient,
  isLegalSnapshot,
  type LegalLocale,
  type LegalSnapshot,
  createAccountSessionClient,
  createRefreshCoordinator,
  exchangeAuthorizationCode,
  retrySupersededRefresh,
  type AccountSession,
  type OAuthClientConfig,
  type OAuthTransaction,
} from '@hallelujahhomechurch/account-client'
import { isAbortError, observeApiFetch, reportResponseFailure } from '../observability'

export type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export type AccountApiOptions = {
  baseUrl: string
  fetcher?: Fetcher
  getAccessToken?: () => string | null
  setAccessToken?: (token: string | null) => void
  refreshAfterUnauthorized?: (rejectedToken: string) => Promise<string | null>
}

export type LoginRequest = {
  email: string
  password: string
  authRequestId?: string
  turnstileToken?: string
}

export type LoginResponse = {
  access_token?: string
  mfa_type?: 'verification_required'
  mfa_token?: string
  redirect_type?: 'oauth' | 'profile'
  redirect_uri?: string
  code?: string
  state?: string
  success?: boolean
  policy_acceptance_required?: true
  policy_token?: string
  terms_version?: string
  privacy_notice_version?: string
}

export type AuthRequestStatus = {
  status: 'active'
  client_id: string
  client_name: string
  expires_at: string
}

export type PolicyCapabilities = {
  snapshot_enforced?: boolean
  enforced: boolean
  terms_version: string
  privacy_notice_version: string
}

export type PolicyAcceptance = {
  snapshot_id?: string
  accepted: true
  terms_version: string
  privacy_notice_version: string
  locale: string
}

export type AuthCapabilities = {
  providers: string[]
  registrationEnabled: boolean
  nicknameWriteEnabled?: boolean
  memberProfileEditEnabled?: boolean
  memberProfileSelfEnabled?: boolean
  memberPassportPhotoEnabled?: boolean
  familyReviewEnabled?: boolean
  familyLinksEnabled?: boolean
  memberDetailsEnabled?: boolean
  emailCorrectionEnabled?: boolean
  policy?: PolicyCapabilities
}

export type OAuthOnboardingStatus = {
  provider: string
  masked_email: string
  email_verification_required?: boolean
  link_confirmation_required?: boolean
  existing_account?: boolean
  requires_link_confirmation?: boolean
  expires_at?: string
  resend_available_at?: string
}

export type AccountNameUpdate = { nickname: string; first_name?: never; last_name?: never } | { first_name: string; last_name: string; nickname?: never }

export type Profile = {
  id: string
  email: string
  nickname?: string
  first_name?: string
  last_name?: string
  avatar_url?: string
  avatar_source?: 'custom' | 'provider' | 'none'
  avatar_status?: 'none' | 'processing' | 'ready' | 'failed'
  is_active?: boolean
  is_email_verified?: boolean
  has_password?: boolean
  roles?: string[]
  permissions?: string[]
  mfa?: {
    enabled: boolean
    methods?: Array<{ type: string; created_at?: string }>
  }
}

export type Device = {
  id: string
  display_name: string
  device_type: 'desktop' | 'mobile' | 'tablet' | string
  browser: string
  os: string
  ip_address: string
  first_seen_at: string
  last_login_at: string
  last_active_at: string
  is_current: boolean
  is_signed_in: boolean
}

export type LinkedAccount = {
  provider: string
  provider_id?: string
  linked_at?: string
}

export type NewsletterPreference = {
  status: 'not_subscribed' | 'pending' | 'subscribed' | 'unsubscribed'
  handoffState?: 'pending' | 'completed' | 'superseded' | 'needs-renewal'
}

function newsletterPreference(value: unknown): NewsletterPreference {
  if (!value || typeof value !== 'object') throw new Error('Invalid newsletter preference')
  const record = value as Record<string, unknown>
  if (typeof record.status !== 'string' || !['not_subscribed', 'pending', 'subscribed', 'unsubscribed'].includes(record.status) ||
      (record.handoffState !== undefined && (typeof record.handoffState !== 'string' || !['pending', 'completed', 'superseded', 'needs-renewal'].includes(record.handoffState)))) {
    throw new Error('Invalid newsletter preference')
  }
  return { status: record.status as NewsletterPreference['status'], ...(record.handoffState === undefined ? {} : { handoffState: record.handoffState as NewsletterPreference['handoffState'] }) }
}

export type MfaSetup = {
  otpauth_url?: string
  qr_code_url?: string
  secret?: string
  backup_codes?: string[]
}

export type LineBindingStatus = 'created' | 'consented' | 'awaiting_line' | 'completed' | 'failed' | 'conflict' | 'expired' | 'cancelled' | 'superseded'

export type LineBindingResult = {
  intent_id: string
  generation: string
  expires_at: string
  status: LineBindingStatus
}

export type LineBindingSummary = Partial<LineBindingResult> & {
  current?: boolean
  line_account_name?: string
  view_nonce?: string
  profile_name?: string
  expires_at: string
}

export type LineBindingPreparation = {
  return_url?: string
  redirect_url?: string
}

type RequestOptions = {
  signal?: AbortSignal
  bindSession?: boolean
  method?: string
  body?: unknown
  auth?: boolean
  retry?: boolean
  csrfRetry?: boolean
  csrf?: boolean
  credentials?: RequestCredentials
  redirect?: RequestRedirect
  recoverWithoutReplay?: boolean
  cache?: RequestCache
}

// WebKit sends Origin: null on body requests under the document's no-referrer
// policy. Keep the origin for CORS without exposing the page path or query.
const memberRequestPolicy = {
  mode: 'same-origin', redirect: 'error', referrerPolicy: 'strict-origin',
} as const

const csrfTokenRequests = new Map<string, Promise<string>>()
const refreshCoordinator = createRefreshCoordinator()

export class ApiError extends Error {
  status: number
  code?: string
  data: unknown
  retryAfter?: string | null
  // The original mutation was rejected; recovery succeeded but no write was replayed.
  authRecovered = false

  constructor(status: number, message: string, code?: string, data?: unknown, retryAfter?: string | null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.data = data
    this.retryAfter = retryAfter
  }
}

export class AccountApi {
  private readonly baseUrl: string
  private readonly fetcher: Fetcher
  private readonly getAccessToken?: () => string | null
  private readonly setAccessToken?: (token: string | null) => void
  private readonly refreshAfterUnauthorized?: (rejectedToken: string) => Promise<string | null>
  private csrfToken: string | null = null
  private familyClient(signal?: AbortSignal) {
    return createAccountFamilyClient((path, options) => this.request<unknown>(path, {
      ...options, signal, bindSession: true, retry: false, csrfRetry: false, recoverWithoutReplay: true,
    }))
  }

  readonly family = {
    ...this.familyClient(),
    listMyFamilyRequests: (signal?: AbortSignal) => this.familyClient(signal).listMyFamilyRequests(),
    submitFamilyRequest: (input: FamilyInput, signal?: AbortSignal) => this.familyClient(signal).submitFamilyRequest(input),
    searchFamily: (query: string, signal?: AbortSignal) => this.familyClient(signal).searchFamily(query),
    listFamilyLinks: (signal?: AbortSignal) => this.familyClient(signal).listFamilyLinks(),
    changeFamilyLink: (input: FamilyLinkInput, signal?: AbortSignal) => this.familyClient(signal).changeFamilyLink(input),
  }

  readonly dataRequests = createAccountDataRequestsClient((path, options) => this.request<unknown>(path, {
    ...options,
    // Writes reconcile their nonce/version in the controller; never replay a lost response.
    ...(options.method !== 'GET' ? { retry: false, csrfRetry: false, recoverWithoutReplay: options.auth !== false } : {}),
  }))
  readonly legal = createAccountLegalClient((path, options) => this.request<unknown>(path, { ...options, cache: 'no-store' }))

  constructor(options: AccountApiOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '')
    this.fetcher = observeApiFetch(options.fetcher ?? globalThis.fetch.bind(globalThis), 'account.request')
    this.getAccessToken = options.getAccessToken
    this.setAccessToken = options.setAccessToken
    this.refreshAfterUnauthorized = options.refreshAfterUnauthorized
  }

  async login(request: LoginRequest) {
    const path = request.authRequestId
      ? `/login?auth_request_id=${encodeURIComponent(request.authRequestId)}`
      : '/login'

    return this.request<LoginResponse>(path, {
      method: 'POST',
      auth: false,
      body: {
        email: request.email,
        password: request.password,
        turnstile_token: request.turnstileToken,
      },
    })
  }

  getAuthRequestStatus(authRequestId: string) {
    return this.request<AuthRequestStatus>('/oauth/request/status', {
      method: 'POST', auth: false, body: { auth_request_id: authRequestId },
    })
  }

  getSession(): Promise<AccountSession> {
    return this.sessionRequest(client => client.getSession())
  }

  async issueAccessToken() {
    try {
      const result = await this.sessionRequest(client => client.issueAccessToken())
      return result.accessToken
    } catch (error) {
      if (error instanceof AccountSessionError) {
        throw new ApiError(error.status, error.message, error.code)
      }
      throw error
    }
  }

  exchangeCode(config: OAuthClientConfig, transaction: OAuthTransaction, code: string) {
    return exchangeAuthorizationCode(config, transaction, code, this.fetcher as typeof fetch)
  }

  async refreshAccessToken() {
    const token = await refreshCoordinator.run(this.baseUrl, () =>
      retrySupersededRefresh(async () => {
        const response = await this.request<{ access_token?: string }>('/refresh', {
          method: 'POST',
          auth: false,
          retry: false,
          body: {},
        })
        return response.access_token ?? null
      }),
    )
    return token
  }

  async getCommonLegalSnapshot(locale: LegalLocale): Promise<LegalSnapshot> {
    const origin = this.baseUrl.replace(/\/account\/v1$/, '')
    const response = await this.fetcher(`${origin}/legal/common?locale=${locale}`, { cache: 'no-store', credentials: 'omit' })
    if (!response.ok) throw new ApiError(response.status, 'Legal documents unavailable')
    const value: unknown = await response.json()
    const snapshot = value && typeof value === 'object' && 'data' in value ? value.data : undefined
    if (!isLegalSnapshot(snapshot) || snapshot.manifest.scope !== 'common' || snapshot.manifest.locale !== locale) {
      throw new ApiError(503, 'Legal documents unavailable')
    }
    return snapshot
  }

  me(signal?: AbortSignal) {
    return this.request<Profile>('/me', { signal })
  }

  updateProfile(body: AccountNameUpdate, signal?: AbortSignal) {
    return this.request<{ message?: string }>('/profile', {
      method: 'PUT', body, signal, bindSession: true, retry: false, csrfRetry: false, recoverWithoutReplay: true,
    })
  }

  uploadAvatar(avatar: Blob) {
    const form = new FormData()
    form.append('avatar', avatar, 'avatar.jpg')
    return this.request<{ avatar_url: string; avatar_status: 'processing' }>('/profile/avatar', { method: 'POST', body: form })
  }

  deleteAvatar() {
    return this.request<void>('/profile/avatar', { method: 'DELETE' })
  }

  changePassword(body: { old_password: string; new_password: string }) {
    return this.request<{ message?: string }>('/change-password', { method: 'POST', body })
  }

  forgotPassword(email: string) {
    return this.request<{ message?: string }>('/forgot-password', {
      method: 'POST',
      auth: false,
      body: { email },
    })
  }

  register(body: AccountNameUpdate & { email: string; password: string; newsletter_opt_in: boolean; turnstile_token?: string; policy?: PolicyAcceptance }) {
    return this.request<{ message?: string }>('/register', {
      method: 'POST',
      auth: false,
      body,
    })
  }

  verifyEmail(token: string) {
    return this.request<{ message?: string }>('/verify-email', {
      method: 'POST',
      auth: false,
      body: { token },
    })
  }

  resendVerificationEmail(email: string, turnstileToken?: string) {
    return this.request<{ message?: string }>('/verification-email/resend', {
      method: 'POST', auth: false, body: { email, turnstile_token: turnstileToken },
    })
  }

  resetPassword(body: { email: string; token: string; new_password: string }) {
    return this.request<{ message?: string }>('/reset-password', {
      method: 'POST',
      auth: false,
      body,
    })
  }

  setupMfa() {
    return this.request<MfaSetup>('/mfa/setup', { method: 'POST', body: {} })
  }

  verifyMfaSetup(code: string) {
    return this.request<{ message?: string }>('/mfa/verify-setup', { method: 'POST', body: { code } })
  }

  verifyMfa(mfaToken: string, code: string) {
    return this.request<LoginResponse>('/mfa/verify', {
      method: 'POST',
      auth: false,
      body: { mfa_token: mfaToken, code },
    })
  }

  disableMfa() {
    return this.request<{ message?: string }>('/mfa/disable', { method: 'POST', body: {} })
  }

  regenerateBackupCodes() {
    return this.request<{ backup_codes?: string[] }>('/mfa/regenerate-backup-codes', {
      method: 'POST',
      body: {},
    })
  }

  listDevices() {
    return this.request<Device[]>('/devices')
  }

  logoutDevice(deviceId: string) {
    return this.request<void>(`/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE' })
  }

  async getNewsletterPreference() {
    return newsletterPreference(await this.request<unknown>('/notification-preferences/newsletter', { cache: 'no-store' }))
  }

  async updateNewsletterPreference(subscribed: boolean) {
    return newsletterPreference(await this.request<unknown>('/notification-preferences/newsletter', {
      method: 'PUT', body: { subscribed },
      retry: false, csrfRetry: false, recoverWithoutReplay: true,
    }))
  }

  listLinkedAccounts() {
    return this.request<LinkedAccount[]>('/linked-accounts')
  }

  unlinkAccount(provider: string) {
    return this.request<void>(`/linked-accounts/${encodeURIComponent(provider)}`, { method: 'DELETE' })
  }

  startLinkedAccountAuthorization(provider: string) {
    return this.request<{ authorization_url: string }>(
      `/linked-accounts/${encodeURIComponent(provider)}/authorize`,
      { method: 'POST', body: {} },
    )
  }

  confirmOAuthLink(token: string) {
    return this.request<{ message?: string }>('/oauth/confirm-link', {
      method: 'POST',
      auth: false,
      body: { token },
    })
  }

  sendOAuthOnboardingCode(token: string, email: string) {
    return this.request<{ message?: string; expires_at?: string; resend_available_at?: string }>('/oauth/onboarding/email', {
      method: 'POST',
      auth: false,
      body: { token, email },
    })
  }

  verifyOAuthOnboardingCode(token: string, code: string) {
    return this.request<OAuthOnboardingStatus>('/oauth/onboarding/verify', {
      method: 'POST',
      auth: false,
      body: { token, code },
    })
  }

  getOAuthOnboardingStatus(token: string) {
    return this.request<OAuthOnboardingStatus>('/oauth/onboarding/status', {
      method: 'POST', auth: false, body: { token },
    })
  }

  completeOAuthOnboarding(token: string, linkExisting: boolean, policy?: PolicyAcceptance) {
    return this.request<LoginResponse>('/oauth/onboarding/confirm', {
      method: 'POST',
      auth: false,
      body: { token, link_existing: linkExisting, policy },
    })
  }

  confirmPolicyAcceptance(token: string, policy: PolicyAcceptance) {
    return this.request<LoginResponse>('/policy-acceptance/confirm', {
      method: 'POST', auth: false, body: { token, policy },
    })
  }

  exchangeLineLinkIntent(token: string) {
    return this.request<LineBindingSummary>('/line/link-intents/exchange', {
      method: 'POST',
      auth: false,
      body: { token },
    })
  }

  getLineLinkIntent() {
    return this.request<LineBindingSummary>('/line/link-intent', { auth: false, cache: 'no-store' })
  }

  restartLineLinkIntent(viewNonce: string) {
    return this.request<LineBindingSummary>('/line/link-intent/restart', {
      method: 'POST', auth: false, cache: 'no-store', body: { view_nonce: viewNonce },
    })
  }

  cancelLineLinkIntent(viewNonce: string) {
    return this.request<LineBindingResult>('/line/link-intent/cancel', {
      method: 'POST', auth: false, cache: 'no-store', body: { view_nonce: viewNonce },
    })
  }

  prepareLineLinkIntent(viewNonce: string | undefined) {
    return this.request<LineBindingPreparation>('/line/link-intent/prepare', {
      method: 'POST',
      body: viewNonce ? { view_nonce: viewNonce } : {},
    })
  }

  logout() {
    return this.request<{ message?: string }>('/logout', { method: 'POST', body: {} })
  }

  logoutAll() {
    return this.sessionRequest(client => client.logoutAll())
  }

  private async sessionRequest<T>(run: (client: ReturnType<typeof createAccountSessionClient>) => Promise<T>) {
    let response: Response | undefined
    const client = createAccountSessionClient({
      baseUrl: this.baseUrl,
      fetcher: async (input, init) => {
        response = await this.fetcher(input, init)
        return response
      },
    })
    try { return await run(client) }
    catch (error) {
      if (response?.ok && error instanceof AccountSessionError && ['INVALID_RESPONSE', 'CSRF_TOKEN_REQUIRED'].includes(error.code ?? '')) reportResponseFailure(response, 'invalid_response')
      throw error
    }
  }

  getSocialLoginUrl(provider: string, authRequestId?: string) {
    const url = `${this.baseUrl}/oauth2/${encodeURIComponent(provider)}/login`
    return authRequestId ? `${url}?auth_request_id=${encodeURIComponent(authRequestId)}` : url
  }

  async getOAuthProviders() {
    return (await this.getAuthCapabilities()).providers
  }

  async getAuthCapabilities(): Promise<AuthCapabilities> {
    const response = await this.request<{ providers?: string[]; registration_enabled?: boolean; nickname_write_enabled?: boolean; member_details_enabled?: boolean; family_review_enabled?: boolean; family_links_enabled?: boolean; member_profile_edit_enabled?: boolean; member_profile_self_enabled?: boolean; member_passport_photo_enabled?: boolean; policy?: PolicyCapabilities; dataRequests?: { emailCorrection?: { enabled?: boolean } } }>(
      '/oauth-providers',
      { auth: false },
    )
    return {
      providers: response.providers ?? [],
      registrationEnabled: response.registration_enabled === true,
      nicknameWriteEnabled: response.nickname_write_enabled === true,
      memberProfileEditEnabled: response.member_profile_edit_enabled === true,
      memberProfileSelfEnabled: response.member_profile_self_enabled === true,
      memberPassportPhotoEnabled: response.member_passport_photo_enabled === true,
      familyReviewEnabled: response.family_review_enabled === true,
      familyLinksEnabled: response.family_links_enabled === true,
      memberDetailsEnabled: response.member_details_enabled === true,
      emailCorrectionEnabled: response.dataRequests?.emailCorrection?.enabled === true,
      policy: response.policy,
    }
  }

  async memberTransportFetch(path: PrivateTransportPath, init: RequestInit, beforeSend?: () => void) {
    const profile = path !== '/member-details/transport-key'
    if (profile) {
      if (this.baseUrl !== '/api/account/v1') throw new Error('same_origin_required')
      init = { ...init, ...memberRequestPolicy,
        referrerPolicy: this.needsCsrf(init.method ?? 'GET') ? memberRequestPolicy.referrerPolicy : 'no-referrer',
      }
    }
    const headers = new Headers(init.headers)
    const token = this.getAccessToken?.()
    if (token) headers.set('Authorization', `Bearer ${token}`)
    if (this.needsCsrf(init.method ?? 'GET')) headers.set('X-CSRF-Token', await this.getCsrfToken())
    if (profile && (token !== this.getAccessToken?.() || init.signal?.aborted)) {
      throw new DOMException('Account session changed', 'AbortError')
    }
    const send = () => this.fetcher(`${this.baseUrl}${path}`, { ...init, headers, credentials: 'include', cache: 'no-store' })
    beforeSend?.()
    let response = await send()
    // Bootstrap has no encrypted operation; only it can use the existing refresh
    // coordinator. A write envelope is never replayed by this transport.
    if (path === '/member-details/transport-key' && response.status === 401) {
      const next = await this.recoverUnauthorized(token ?? null)
      const current = this.getAccessToken?.() ?? null
      if (next && (current === token || current === next)) { this.setAccessToken?.(next); headers.set('Authorization', `Bearer ${next}`); response = await send() }
    }
    if (response.status === 403 && this.needsCsrf(init.method ?? 'GET') && await memberCsrfFailure(response.clone())) this.csrfToken = null
    return response
  }

  private async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const initialToken = options.bindSession ? this.getAccessToken?.() : undefined
    const checkSession = () => {
      options.signal?.throwIfAborted()
      if (options.bindSession && (!initialToken || this.getAccessToken?.() !== initialToken)) {
        throw new DOMException('Account session changed', 'AbortError')
      }
    }
    checkSession()
    const method = options.method ?? 'GET'
    const headers: Record<string, string> = { accept: 'application/json' }

    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
    let requestBody: BodyInit | undefined
    if (options.body !== undefined) {
      requestBody = isFormData ? (options.body as FormData) : JSON.stringify(options.body)
    }

    if (options.body !== undefined && !isFormData) {
      headers['content-type'] = 'application/json'
    }

    if (options.csrf !== false && this.needsCsrf(method)) {
      headers['x-csrf-token'] = await this.getCsrfToken()
    }

    // CSRF acquisition is shared. A late completion cannot authorize an obsolete caller.
    checkSession()
    const previousToken = initialToken ?? this.getAccessToken?.() ?? null
    if (options.auth !== false) {
      if (previousToken) {
        headers.authorization = `Bearer ${previousToken}`
      }
    }

    const response = await this.fetcher(`${this.baseUrl}${path}`, {
      method,
      credentials: options.credentials ?? 'include',
      ...(options.signal && { signal: options.signal }),
      ...(options.redirect ? { redirect: options.redirect } : {}),
      ...(options.cache ? { cache: options.cache } : {}),
      ...(options.bindSession && this.needsCsrf(method) ? memberRequestPolicy : {}),
      headers,
      body: requestBody,
    })

    checkSession()
    if (response.status === 403 && options.csrf !== false && this.needsCsrf(method)) {
      const data = await response.clone().json().catch(() => undefined) as { error_code?: string } | undefined
      if (['ACC_AUTH_CSRF_INVALID', 'ACC_CSRF_TOKEN_INVALID', 'ACC_CSRF_TOKEN_MISSING'].includes(data?.error_code ?? '')) {
        this.csrfToken = null
        if (options.csrfRetry !== false) return this.request<T>(path, { ...options, csrfRetry: false })
      }
    }

    let authRecovered = false
    if (response.status === 401 && options.auth !== false && options.recoverWithoutReplay) {
      const token = await this.recoverUnauthorized(previousToken)
      const currentToken = this.getAccessToken?.() ?? null
      if (token && (currentToken === previousToken || currentToken === token)) {
        this.setAccessToken?.(token)
        authRecovered = true
      }
    }

    if (
      response.status === 401 &&
      options.auth !== false &&
      options.retry !== false &&
      path !== '/refresh'
    ) {
      const token = await this.recoverUnauthorized(previousToken)
      const currentToken = this.getAccessToken?.() ?? null
      if (token && (currentToken === previousToken || currentToken === token)) {
        this.setAccessToken?.(token)
        return this.request<T>(path, { ...options, retry: false })
      }
    }

    try { return await this.readResponse<T>(response) }
    catch (error) {
      if (error instanceof ApiError) error.authRecovered = authRecovered
      throw error
    }
  }

  private recoverUnauthorized(rejectedToken: string | null) {
    if (this.refreshAfterUnauthorized && rejectedToken) {
      return this.refreshAfterUnauthorized(rejectedToken)
    }
    return this.refreshAccessToken()
  }

  private async getCsrfToken() {
    if (this.csrfToken) return this.csrfToken

    let request = csrfTokenRequests.get(this.baseUrl)
    if (!request) {
      request = this.fetcher(`${this.baseUrl}/csrf-token`, {
        credentials: 'include',
        headers: { accept: 'application/json' },
      }).then(async (response) => {
        const data = await this.readResponse<{ csrf_token?: string }>(response)
        if (!data?.csrf_token) {
          reportResponseFailure(response, 'invalid_response')
          throw new ApiError(response.status, 'CSRF token missing')
        }
        return data.csrf_token
      }).finally(() => {
        csrfTokenRequests.delete(this.baseUrl)
      })
      csrfTokenRequests.set(this.baseUrl, request)
    }

    this.csrfToken = await request
    return this.csrfToken
  }

  private needsCsrf(method: string) {
    return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())
  }

  private async readResponse<T>(response: Response): Promise<T> {
    if (response.status === 204) {
      return undefined as T
    }

    let data: unknown
    try {
      const text = await response.text()
      data = text ? JSON.parse(text) : undefined
    } catch (error) {
      if (response.ok && !isAbortError(error)) reportResponseFailure(response, 'invalid_response')
      throw error
    }

    if (!response.ok) {
      const message =
        typeof data === 'object' &&
        data !== null &&
        'message' in data &&
        typeof data.message === 'string'
          ? data.message
          : `Request failed with status ${response.status}`
      const code =
        typeof data === 'object' &&
        data !== null &&
        'errorCode' in data && typeof data.errorCode === 'string' ? data.errorCode
          : typeof data === 'object' && data !== null && 'error_code' in data && typeof data.error_code === 'string' ? data.error_code : undefined

      throw new ApiError(response.status, message, code, data, response.headers.get('Retry-After'))
    }

    return data as T
  }
}
