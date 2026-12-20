import { markLoginCompleted } from '../lib/analytics-events'
/* oxlint-disable react/only-export-components */
import {
  createOAuthTransaction,
  createAccountSessionClient,
  createBrowserAccountAuthRuntime,
  createNavigationPresentation,
  type NavigationPresentation,
  type NavigationPresentationStore,
  currentReturnTo,
  resolveAccountAuth,
  validateOAuthState,
  type AccountSession,
  type OAuthTokenResponse,
  type OAuthTransaction,
} from '@hallelujahhomechurch/account-client'
import { canAccessAdmin } from '@hallelujahhomechurch/account-client/admin-access'
import { createOperationsClient } from '@hallelujahhomechurch/operations-client'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useLocation } from 'react-router-dom'
import { useLocale } from '../i18n/locale-context'
import { AccountApi, ApiError, type LoginRequest, type LoginResponse, type Profile } from '../lib/api'
import { MockAccountApi } from '../lib/mock-account-api'
import { OperationsApi, type OperationsApiClient } from '../lib/operations-api'
import { observeApiFetch, recordAccountAuthEvent } from '../observability'
import {
  accountOAuthConfig,
  buildAccountAuthorizeUrl,
  buildNativeAuthCompletionPath,
  buildOAuthRedirectUrl,
  clearAccountOAuthTransaction,
  readAccountOAuthTransaction,
  readRuntimeConfig,
  saveAccountOAuthTransaction,
  type RuntimeConfig,
} from '../lib/redirects'
import { isAuthRoutePath } from './auth-routes'

export type MfaChallenge = {
  type: 'verification_required'
  token: string
}

export type AuthApi = {
  getSession?: () => Promise<AccountSession>
  issueAccessToken?: () => Promise<string>
  login: (request: LoginRequest) => Promise<LoginResponse>
  me: (signal?: AbortSignal) => Promise<Profile>
  refreshAccessToken: () => Promise<string | null>
  logout: () => Promise<unknown>
  exchangeCode?: (
    config: ReturnType<typeof accountOAuthConfig>,
    transaction: OAuthTransaction,
    code: string,
  ) => Promise<OAuthTokenResponse>
} & Partial<AccountApi>

type AuthContextValue = {
  navigation: NavigationPresentation
  presentation: NavigationPresentationStore
  status: AuthStatus
  accessToken: string | null
  profile: Profile | null
  staffPermissions: readonly string[] | null
  mfaChallenge: MfaChallenge | null
  isBootstrapping: boolean
  bootstrapError: string | null
  logoutError: string | null
  api: AuthApi
  operationsApi: OperationsApiClient
  login: (request: LoginRequest, signal?: AbortSignal) => Promise<LoginResponse>
  completeLogin: (request: () => Promise<LoginResponse>, signal?: AbortSignal) => Promise<LoginResponse>
  verifyMfa: (code: string, signal?: AbortSignal) => Promise<LoginResponse>
  completeOAuthCallback: (code: string, state: string, isActive?: () => boolean) => Promise<string>
  startAuthorization: (returnTo: string) => Promise<void>
  refreshProfile: (signal?: AbortSignal) => Promise<Profile>
  logout: () => Promise<void>
  retrySession: () => Promise<void>
  clearLocalSession: (redirectTo?: string) => void
  navigateExternal: NavigateExternal
}

type NavigateExternal = (url: string, mode?: 'assign' | 'replace') => void

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous' | 'mfa' | 'unavailable'

type AuthState = {
  status: AuthStatus
  accessToken: string | null
  profile: Profile | null
  mfaChallenge: MfaChallenge | null
  bootstrapError: string | null
  logoutError: string | null
}

const emptyAuthState: AuthState = {
  status: 'loading',
  accessToken: null,
  profile: null,
  mfaChallenge: null,
  bootstrapError: null,
  logoutError: null,
}

const AuthContext = createContext<AuthContextValue | null>(null)
const subscribeWithoutRuntime = () => () => {}
const noRuntimeSnapshot = () => null
const emptyStaffPermissions: readonly string[] = []

export type AuthErrorLabels = {
  sessionCheckFailed: string
  signOutFailed: string
}

const defaultAuthErrorLabels: AuthErrorLabels = {
  sessionCheckFailed: 'Unable to check your sign-in status. Try again.',
  signOutFailed: 'Unable to sign out. Try again.',
}

type AuthProviderProps = {
  children: ReactNode
  api?: AuthApi
  operationsApi?: OperationsApiClient
  config?: RuntimeConfig
  restoreSession?: boolean
  navigateAfterLogout?: (url: string) => void
  navigateExternal?: NavigateExternal
  route?: Pick<Location, 'pathname' | 'search' | 'hash'>
  authorizeMissingSession?: boolean
  errorLabels?: AuthErrorLabels
}

function defaultNavigateAfterLogout(url: string) {
  window.location.replace(url)
}

function defaultNavigateExternal(url: string, mode: 'assign' | 'replace' = 'assign') {
  window.location[mode](url)
}

function hasSharedSignOut() {
  return document.cookie.split(';').some((cookie) => cookie.trim() === 'hhc_sso_hint=0')
}

export function AuthProvider({
  children,
  api: injectedApi,
  operationsApi: injectedOperationsApi,
  config: suppliedConfig,
  restoreSession = true,
  navigateAfterLogout = defaultNavigateAfterLogout,
  navigateExternal = defaultNavigateExternal,
  route = window.location,
  authorizeMissingSession = false,
  errorLabels = defaultAuthErrorLabels,
}: AuthProviderProps) {
  const [config] = useState(() => suppliedConfig ?? readRuntimeConfig())
  const presentation = useMemo(() => createNavigationPresentation({ key: 'hhc:navigation:account-web', allowedIds: ['shell', 'admin', 'resources'] }), [])
  const navigation = useSyncExternalStore(presentation.subscribe, presentation.getSnapshot)
  const tokenRef = useRef<string | null>(null)
  const [state, setState] = useState<AuthState>(emptyAuthState)
  const stateRef = useRef<AuthState>(emptyAuthState)
  const errorLabelsRef = useRef(errorLabels)
  errorLabelsRef.current = errorLabels
  const authorizationRef = useRef<Promise<void> | null>(null)
  const authRevisionRef = useRef(0)
  const initialRouteRef = useRef({
    pathname: route.pathname,
    search: route.search,
    hash: route.hash,
  })
  const revalidationRef = useRef<Promise<void> | null>(null)
  const bootstrapRef = useRef<{
    api: AuthApi
    revision: number
    promise: Promise<AuthState>
  } | null>(null)

  const setTokenRef = useCallback((token: string | null) => {
    tokenRef.current = token
  }, [])

  const commitState = useCallback((next: AuthState) => {
    if (next.status === 'anonymous' || next.status === 'mfa') presentation.clear()
    if (next.status === 'authenticated' && next.profile && next.profile !== stateRef.current.profile) {
      presentation.identify(next.profile.id)
      presentation.capture(next.profile.id)('account', ['shell', ...(canAccessAdmin(next.profile.permissions ?? []) ? ['admin'] : [])])
    }
    tokenRef.current = next.accessToken
    stateRef.current = next
    setState(next)
  }, [presentation])

  const patchState = useCallback((patch: Partial<AuthState>) => {
    commitState({ ...stateRef.current, ...patch })
  }, [commitState])

  const sessionClient = useMemo(() => {
    if (injectedApi || config.mockApi) return null
    return createAccountSessionClient({ baseUrl: config.accountApiBaseUrl, fetcher: observeApiFetch(globalThis.fetch.bind(globalThis), 'account.session') })
  }, [config.accountApiBaseUrl, config.mockApi, injectedApi])
  const authRuntime = useMemo(
    () => sessionClient ? createBrowserAccountAuthRuntime({ client: sessionClient, onEvent: recordAccountAuthEvent, presentation }) : null,
    [sessionClient, presentation],
  )

  const runtimeSession = useSyncExternalStore(
    authRuntime?.subscribe ?? subscribeWithoutRuntime,
    authRuntime?.getSnapshot ?? noRuntimeSnapshot,
  )

  const api = useMemo<AuthApi>(() => {
    if (injectedApi) return injectedApi
    if (config.mockApi) return new MockAccountApi() as AuthApi

    return new AccountApi({
      baseUrl: config.accountApiBaseUrl,
      getAccessToken: () => tokenRef.current,
      setAccessToken: setTokenRef,
      refreshAfterUnauthorized: authRuntime
        ? (rejectedToken) => authRuntime.refreshAfterUnauthorized(rejectedToken)
        : undefined,
    }) as AuthApi
  }, [authRuntime, config.accountApiBaseUrl, config.mockApi, injectedApi, setTokenRef])

  const refreshOperationsToken = useCallback(async (rejectedToken: string) => {
    // An obsolete operation must not retry as a newer identity.
    if (tokenRef.current !== rejectedToken) return null
    const revision = authRevisionRef.current
    const token = authRuntime
      ? await authRuntime.refreshAfterUnauthorized(rejectedToken)
      : await api.refreshAccessToken()
    if (revision !== authRevisionRef.current) return null
    if (token) setTokenRef(token)
    return token
  }, [api, authRuntime, setTokenRef])

  const operationsApi = useMemo<OperationsApiClient>(() => {
    if (injectedOperationsApi) return injectedOperationsApi
    const options = {
      baseUrl: config.operationsApiBaseUrl ?? '/',
      getAccessToken: async () => tokenRef.current,
      refreshAfterUnauthorized: refreshOperationsToken,
    }
    return new OperationsApi(createOperationsClient(options))
  }, [config.operationsApiBaseUrl, injectedOperationsApi, refreshOperationsToken])
  const refreshProfile = useCallback(async (signal?: AbortSignal) => {
    const revision = authRevisionRef.current
    const nextProfile = await api.me(signal)
    signal?.throwIfAborted()
    if (revision === authRevisionRef.current) {
      patchState({
        status: 'authenticated',
        profile: nextProfile,
        bootstrapError: null,
      })
    }
    return nextProfile
  }, [api, patchState])

  const beginAuthorization = useCallback((returnTo: string) => {
    if (authorizationRef.current) return authorizationRef.current
    const request = (async () => {
      const transaction = await createOAuthTransaction(returnTo)
      saveAccountOAuthTransaction(transaction)
      navigateExternal(buildAccountAuthorizeUrl(config, transaction).toString())
    })()
    authorizationRef.current = request
    void request.catch(() => {
      authorizationRef.current = null
    })
    return request
  }, [config, navigateExternal])

  const completeOAuthCallback = useCallback(async (code: string, state: string, isActive?: () => boolean) => {
    const transaction = readAccountOAuthTransaction()
    if (!validateOAuthState(transaction, state)) {
      throw new Error('OAuth state did not match this browser session.')
    }
    if (!api.exchangeCode) throw new Error('OAuth code exchange is unavailable.')
    if (isActive?.() === false) throw new DOMException('Authentication attempt superseded.', 'AbortError')

    authRevisionRef.current += 1
    const revision = authRevisionRef.current
    const assertCurrent = () => {
      if (revision !== authRevisionRef.current || isActive?.() === false) throw new DOMException('Authentication attempt superseded.', 'AbortError')
    }
    let response: OAuthTokenResponse
    try {
      response = await api.exchangeCode(accountOAuthConfig(config), transaction, code)
    } catch (error) {
      assertCurrent()
      throw error
    }
    assertCurrent()
    const previousToken = stateRef.current.accessToken
    setTokenRef(response.access_token)
    let nextProfile: Profile
    try {
      nextProfile = await api.me()
    } catch (error) {
      if (revision === authRevisionRef.current) setTokenRef(previousToken)
      assertCurrent()
      throw error
    }
    if (revision === authRevisionRef.current && isActive?.() === false) setTokenRef(previousToken)
    assertCurrent()
    commitState({
      status: 'authenticated',
      accessToken: response.access_token,
      profile: nextProfile,
      mfaChallenge: null,
      bootstrapError: null,
      logoutError: null,
    })
    markLoginCompleted()
    clearAccountOAuthTransaction()
    return transaction.returnTo
  }, [api, commitState, config, setTokenRef])

  const completeLogin = useCallback(
    async (request: () => Promise<LoginResponse>, signal?: AbortSignal) => {
      signal?.throwIfAborted()
      const revision = ++authRevisionRef.current
      const assertCurrent = () => {
        signal?.throwIfAborted()
        if (revision !== authRevisionRef.current) throw new DOMException('Authentication attempt superseded.', 'AbortError')
      }
      assertCurrent()
      let response: LoginResponse
      try {
        response = await request()
      } catch (error) {
        assertCurrent()
        throw error
      }
      assertCurrent()
      if (response.policy_acceptance_required && response.policy_token) {
        commitState({ ...emptyAuthState, status: 'anonymous' })
        return response
      }

      if (response.mfa_type && response.mfa_token) {
        commitState({
          status: 'mfa',
          accessToken: null,
          profile: null,
          mfaChallenge: { type: response.mfa_type, token: response.mfa_token },
          bootstrapError: null,
          logoutError: null,
        })
        return response
      }

      if (response.redirect_type === 'oauth' && response.redirect_uri && response.code && response.state) {
        const callback = buildOAuthRedirectUrl(
          response.redirect_uri,
          response.code,
          response.state,
          config,
        )
        navigateExternal(callback.startsWith('hhc-presenter:')
          ? buildNativeAuthCompletionPath(callback, config)
          : callback, 'replace')
        return response
      }

      if (response.access_token) {
        const previousToken = stateRef.current.accessToken
        setTokenRef(response.access_token)
        let nextProfile: Profile
        try {
          nextProfile = await api.me()
        } catch (error) {
          if (revision === authRevisionRef.current) setTokenRef(previousToken)
          assertCurrent()
          throw error
        }
        if (revision === authRevisionRef.current && signal?.aborted) setTokenRef(previousToken)
        assertCurrent()
        commitState({
          status: 'authenticated',
          accessToken: response.access_token,
          profile: nextProfile,
          mfaChallenge: null,
          bootstrapError: null,
          logoutError: null,
        })
        markLoginCompleted()
      }

      return response
    },
    [api, commitState, config, navigateExternal, setTokenRef],
  )

  const login = useCallback(
    (request: LoginRequest, signal?: AbortSignal) => completeLogin(() => api.login(request), signal),
    [api, completeLogin],
  )

  const verifyMfa = useCallback(async (code: string, signal?: AbortSignal) => {
    const challenge = stateRef.current.mfaChallenge
    if (!challenge || !api.verifyMfa) throw new Error('MFA verification is unavailable.')
    try {
      return await completeLogin(() => api.verifyMfa!(challenge.token, code), signal)
    } catch (error) {
      if (error instanceof ApiError && ['ACC_MFA_TOKEN_INVALID', 'ACC_MFA_CODE_EXPIRED'].includes(error.code ?? '')) {
        commitState({ ...emptyAuthState, status: 'anonymous' })
      }
      throw error
    }
  }, [api, commitState, completeLogin])

  const logout = useCallback(async () => {
    authRevisionRef.current += 1
    patchState({ logoutError: null })
    try {
      if (authRuntime) await authRuntime.signOut()
      else await (api.logoutAll ? api.logoutAll() : api.logout())
      authRuntime?.clear()
      commitState({ ...emptyAuthState, status: 'anonymous' })
      navigateAfterLogout('/login?signed_out=1')
    } catch {
      if (api.getSession) {
        const session = await resolveAccountAuth({ getSession: api.getSession })
        if (session.status === 'anonymous') {
          commitState({ ...emptyAuthState, status: 'anonymous' })
          navigateAfterLogout('/login?signed_out=1')
          return
        }
      }
      patchState({ logoutError: errorLabelsRef.current.signOutFailed })
    }
  }, [api, authRuntime, commitState, navigateAfterLogout, patchState])

  const clearLocalSession = useCallback((redirectTo = '/login?signed_out=1') => {
    authRevisionRef.current += 1
    authRuntime?.clear()
    commitState({ ...emptyAuthState, status: 'anonymous' })
    navigateAfterLogout(redirectTo)
  }, [authRuntime, commitState, navigateAfterLogout])

  const resolveSharedSignOut = useCallback(async (): Promise<AuthState | null> => {
    if (config.mockApi || !hasSharedSignOut()) return null
    if (stateRef.current.status === 'anonymous') return { ...emptyAuthState, status: 'anonymous' }
    try {
      await (api.logoutAll ? api.logoutAll() : api.logout())
      return { ...emptyAuthState, status: 'anonymous' }
    } catch {
      return {
        ...stateRef.current,
        status: 'unavailable',
        accessToken: null,
        bootstrapError: errorLabelsRef.current.sessionCheckFailed,
      }
    }
  }, [api, config.mockApi])

  const resolveState = useCallback(async (revision: number): Promise<AuthState> => {
    const session = authRuntime
      ? await authRuntime.start()
      : api.getSession
        ? await resolveAccountAuth({ getSession: api.getSession })
        : { status: 'authenticated' as const }
    if (session.status === 'anonymous') return { ...emptyAuthState, status: 'anonymous' }
    if (session.status === 'unavailable') {
      return {
        ...stateRef.current,
        status: 'unavailable',
        bootstrapError: errorLabelsRef.current.sessionCheckFailed,
      }
    }
    const sharedSignOut = await resolveSharedSignOut()
    if (sharedSignOut) return sharedSignOut

    try {
      const token = authRuntime
        ? await authRuntime.getAccessToken()
        : api.issueAccessToken
          ? await api.issueAccessToken()
          : await api.refreshAccessToken()
      if (!token) return { ...emptyAuthState, status: 'anonymous' }
      if (revision !== authRevisionRef.current) return stateRef.current
      setTokenRef(token)
      const nextProfile = await api.me()
      if (revision !== authRevisionRef.current) return stateRef.current
      return {
        status: 'authenticated',
        accessToken: token,
        profile: nextProfile,
        mfaChallenge: null,
        bootstrapError: null,
        logoutError: null,
      }
    } catch (error) {
      if (error instanceof ApiError && (error.status === 400 || error.status === 401 || error.status === 409)) {
        return { ...emptyAuthState, status: 'anonymous' }
      }
      return {
        ...stateRef.current,
        status: 'unavailable',
        bootstrapError: errorLabelsRef.current.sessionCheckFailed,
      }
    }
  }, [api, authRuntime, resolveSharedSignOut, setTokenRef])

  const revalidateSession = useCallback(() => {
    if (revalidationRef.current) return revalidationRef.current
    const revision = authRevisionRef.current
    const resolveRevalidation = async () => {
      if (stateRef.current.status === 'loading' && bootstrapRef.current) {
        return bootstrapRef.current.promise
      }
      if (stateRef.current.status !== 'authenticated' || !tokenRef.current) {
        return resolveState(revision)
      }
      const sharedSignOut = await resolveSharedSignOut()
      if (sharedSignOut) return sharedSignOut
      try {
        const profile = await api.me()
        return { ...stateRef.current, accessToken: tokenRef.current, profile, bootstrapError: null }
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) {
          return { ...stateRef.current, status: 'unavailable' as const, bootstrapError: errorLabelsRef.current.sessionCheckFailed }
        }
      }
      try {
        const previousToken = tokenRef.current
        const token = authRuntime
          ? await authRuntime.refreshAfterUnauthorized(previousToken)
          : await api.refreshAccessToken()
        if (!token) return { ...emptyAuthState, status: 'anonymous' as const }
        if (revision !== authRevisionRef.current) return stateRef.current
        setTokenRef(token)
        let profile: Profile
        try {
          profile = await api.me()
        } catch (error) {
          if (revision === authRevisionRef.current) setTokenRef(previousToken)
          throw error
        }
        if (revision !== authRevisionRef.current) return stateRef.current
        return { ...stateRef.current, status: 'authenticated' as const, accessToken: token, profile, bootstrapError: null }
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 409)) {
          return { ...emptyAuthState, status: 'anonymous' as const }
        }
        return { ...stateRef.current, status: 'unavailable' as const, bootstrapError: errorLabelsRef.current.sessionCheckFailed }
      }
    }
    const request = resolveRevalidation()
      .then(async (next) => {
        if (revision !== authRevisionRef.current) return
        if (
          next.status === 'anonymous'
          && authorizeMissingSession
          && !config.mockApi
          && !hasSharedSignOut()
          && !isAuthRoutePath(window.location.pathname)
        ) {
          await beginAuthorization(currentReturnTo(window.location))
          return
        }
        commitState(next)
      })
      .finally(() => {
        revalidationRef.current = null
      })
    revalidationRef.current = request
    return request
  }, [api, authRuntime, authorizeMissingSession, beginAuthorization, commitState, config.mockApi, resolveSharedSignOut, resolveState, setTokenRef])

  useEffect(() => presentation.onInvalidate(() => {
    const revision = ++authRevisionRef.current
    const signedOut = hasSharedSignOut() ? resolveSharedSignOut() : null
    authRuntime?.clear()
    commitState({ ...emptyAuthState, status: 'anonymous' })
    if (signedOut) void signedOut.then(next => { if (next && revision === authRevisionRef.current) commitState(next) })
  }), [authRuntime, commitState, presentation, resolveSharedSignOut])

  useEffect(() => {
    if (!authRuntime) return
    const unsubscribe = authRuntime.subscribe(() => {
      const snapshot = authRuntime.getSnapshot()
      if (snapshot.status === 'authenticated') {
        if (stateRef.current.profile && stateRef.current.profile.id !== snapshot.session.user.id) {
          authRevisionRef.current += 1
          bootstrapRef.current = null
          revalidationRef.current = null
          commitState({ ...emptyAuthState })
          void revalidateSession()
        }
        if (snapshot.session.permissionAvailability.status === 'available') {
          presentation.capture(snapshot.session.user.id)('account', ['shell', ...(canAccessAdmin(snapshot.session.permissions) ? ['admin'] : [])])
        }
      }
      if (snapshot.status === 'anonymous') {
        if (stateRef.current.status === 'loading' && bootstrapRef.current) return
        authRevisionRef.current += 1
        commitState({ ...emptyAuthState, status: 'anonymous' })
      }
    })
    return () => {
      unsubscribe()
      authRuntime.dispose()
    }
  }, [authRuntime, commitState, presentation, revalidateSession])

  useEffect(() => {
    let alive = true

    if (!restoreSession) {
      if (stateRef.current.status === 'loading') {
        commitState({ ...emptyAuthState, status: 'anonymous' })
      }
      return () => {
        alive = false
      }
    }

    if (!bootstrapRef.current || bootstrapRef.current.api !== api) {
      bootstrapRef.current = {
        api,
        revision: authRevisionRef.current,
        promise: resolveState(authRevisionRef.current),
      }
    }

    bootstrapRef.current.promise
      .then(async (result) => {
        if (!alive || bootstrapRef.current?.revision !== authRevisionRef.current) return
        const shouldAuthorize = authorizeMissingSession
          && !config.mockApi
          && !hasSharedSignOut()
          && !isAuthRoutePath(initialRouteRef.current.pathname)
        if (result.status === 'anonymous' && shouldAuthorize) {
          await beginAuthorization(currentReturnTo(initialRouteRef.current))
          return
        }
        if (alive && bootstrapRef.current?.revision === authRevisionRef.current) commitState(result)
      })

    return () => {
      alive = false
    }
  }, [api, authorizeMissingSession, beginAuthorization, commitState, config.mockApi, resolveState, restoreSession])

  useEffect(() => {
    if (!restoreSession || authRuntime) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void revalidateSession(), 150)
    }
    const onFocus = () => {
      if (document.visibilityState === 'visible') schedule()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') schedule()
    }
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) schedule()
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [authRuntime, restoreSession, revalidateSession])

  let staffPermissions: readonly string[] | null = null
  if (state.status === 'authenticated' && state.profile) {
    if (!authRuntime) {
      staffPermissions = state.profile.permissions ?? emptyStaffPermissions
    } else if (
      runtimeSession?.status === 'authenticated'
      && runtimeSession.session.user.id === state.profile.id
      && runtimeSession.session.permissionAvailability.status === 'available'
    ) {
      staffPermissions = runtimeSession.session.permissions
    }
  }

  const value = useMemo(
    () => ({
      ...state,
      navigation,
      presentation,
      staffPermissions,
      isBootstrapping: state.status === 'loading',
      api,
      operationsApi,
      login,
      completeLogin,
      verifyMfa,
      completeOAuthCallback,
      startAuthorization: beginAuthorization,
      refreshProfile,
      logout,
      retrySession: revalidateSession,
      clearLocalSession,
      navigateExternal,
    }),
    [navigation, presentation, api, beginAuthorization, clearLocalSession, completeLogin, completeOAuthCallback, login, logout, navigateExternal, operationsApi, refreshProfile, revalidateSession, staffPermissions, state, verifyMfa],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function RoutedAuthProvider({ children, api, config, errorLabels, navigateExternal, restoreSession }: AuthProviderProps) {
  const route = useLocation()
  const { messages } = useLocale()
  return (
    <AuthProvider
      api={api}
      config={config}
      errorLabels={errorLabels ?? messages.authErrors}
      route={route}
      restoreSession={restoreSession ?? !['/oauth/callback', '/policy/acceptance'].includes(route.pathname)}
      authorizeMissingSession
      navigateExternal={navigateExternal}
    >
      {children}
    </AuthProvider>
  )
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) {
    throw new Error('useAuth must be used inside AuthProvider')
  }
  return value
}
