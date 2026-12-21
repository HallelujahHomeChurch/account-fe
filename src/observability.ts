import { isEmailCorrectionVerificationPath } from './lib/email-correction-entry'
import type { ErrorInfo } from 'react'
import type { Breadcrumb } from '@sentry/react'
import type { AccountAuthEvent } from '@hallelujahhomechurch/account-client'

const sensitiveValue = /\b(code|token|access_token|refresh_token|id_token|verification_token|reset_token|sig|signature)=([^\s&#]+)/gi
const email = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi
const absoluteUrl = /https?:\/\/[^\s"'<>]+/gi
const requestId = /^[A-Za-z0-9._:-]{1,128}$/
let addSentryBreadcrumb = (_breadcrumb: Breadcrumb) => {}
let sentryReady: Promise<typeof import('@sentry/react') | undefined> | undefined
type ApiContext = { operation: string; method: string; status?: number; request_id?: string; endpoint?: string; decode_stage?: string; error_name?: string; online?: boolean; visibility?: string }
type FailureKind = 'network' | 'http' | 'invalid_response'
const responseContexts = new WeakMap<Response, ApiContext>()
const reportedErrors = new WeakSet<object>()

export function isAbortError(error: unknown) {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
}

export function recordAccountAuthEvent(event: AccountAuthEvent) {
  // Transport errors are already reported by the session client's observed fetch.
  if (event.outcome === 'failed' && event.status !== undefined && event.status >= 200 && event.status < 300 && ['INVALID_RESPONSE', 'CSRF_TOKEN_REQUIRED'].includes(event.errorCode ?? '')) {
    const diagnostics = event as AccountAuthEvent & { endpoint?: unknown; method?: unknown; decodeStage?: unknown }
    const endpoint = typeof diagnostics.endpoint === 'string' && ['csrf', 'access_token', 'refresh', 'session', 'logout', 'logout_all', 'oauth_token', 'unknown'].includes(diagnostics.endpoint) ? diagnostics.endpoint : undefined
    const method = diagnostics.method === 'GET' || diagnostics.method === 'POST' ? diagnostics.method : event.stage === 'session' || event.errorCode === 'CSRF_TOKEN_REQUIRED' ? 'GET' : 'UNKNOWN'
    const decodeStage = typeof diagnostics.decodeStage === 'string' && ['content_type', 'json', 'schema'].includes(diagnostics.decodeStage) ? diagnostics.decodeStage : undefined
    reportApiFailure({ operation: `account.session.${event.stage}`, method, status: event.status, request_id: event.requestId, ...(endpoint ? {endpoint} : {}), ...(decodeStage ? {decode_stage: decodeStage} : {}) }, 'invalid_response')
  }
}

export function reportApiFailure(context: ApiContext, kind: FailureKind, response?: Response, originalError?: unknown) {
  if (typeof originalError === 'object' && originalError !== null) {
    if (reportedErrors.has(originalError)) return
    reportedErrors.add(originalError)
  }
  const id = response?.headers.get('X-HHC-Request-ID') ?? context.request_id
  const status = response?.status ?? context.status
  // Never capture the original exception: it can contain response bodies or search input.
  const error = new Error(`API request failed (${kind})`)
  error.name = 'ApiRequestFailure'
  void initObservability()?.then(sentry => {
    sentry?.captureException(error, {
      tags: { api_failure: kind, operation: context.operation, method: context.method },
      contexts: { api: { operation: context.operation, method: context.method, ...(context.endpoint ? {endpoint: context.endpoint} : {}), ...(context.decode_stage ? {decode_stage: context.decode_stage} : {}), ...(kind === 'network' ? {error_name: safeErrorName(originalError), online: navigator.onLine, visibility: document.visibilityState} : {}), ...(status !== undefined ? { status } : {}), ...(id && requestId.test(id) ? { request_id: id } : {}) } },
      fingerprint: ['api-failure', context.operation, context.method, kind],
    })
  }).catch(() => {})
}

export function reportResponseFailure(response: Response, kind: FailureKind) {
  const context = responseContexts.get(response)
  if (context) reportApiFailure(context, kind, response)
}

/** Scoped to the supplied client; preserves arguments, response and retry ownership. */
export function observeApiFetch(fetcher: typeof fetch, operation: string): typeof fetch {
  return async (input, init) => {
    if (String(input) === '/api/account/v1/member-profile/passport-photo') return fetcher(input, init)
    const context = { operation, endpoint: accountEndpoint(input), method: (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase() }
    let response: Response
    try { response = await fetcher(input, init) }
    catch (error) {
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
      if (!signal?.aborted && !isAbortError(error)) reportApiFailure(context, 'network', undefined, error)
      throw error
    }
    responseContexts.set(response, context)
    recordRequestId(response)
    if (response.status >= 500) reportApiFailure(context, 'http', response)
    return response
  }
}

function sanitizeText(value: string) {
  return value
    .replace(absoluteUrl, (candidate) => {
      try {
        const url = new URL(candidate)
        return `${url.origin}${url.pathname}`
      } catch {
        return '[redacted-url]'
      }
    })
    .replace(/(\/api\/account\/v1\/dsr\/downloads\/)[A-Za-z0-9_=-]+/g, '$1[redacted]')
    .replace(email, '[redacted-email]')
    .replace(sensitiveValue, '$1=[redacted]')
}

const memberPrivateFields = new Set(['mfaCode', 'imageBase64', 'subjectId', 'singleName', 'phone', 'familyName', 'givenName', 'gender', 'identityDocument', 'mobile',
  'passportFamilyName', 'passportGivenName', 'passportName', 'passportAlias', 'nationality', 'passportNumber', 'passportExpiry',
  'issuingCountry', 'birthDate', 'address', 'emergencyName', 'emergencyMobile',
  'emergencyLinkId', 'emergencyRelationship', 'relationship', 'relationships', 'invitedAs', 'responseKey', 'X-HHC-Member-Envelope'])
function memberPrivateContext(event?: Record<string, unknown>) {
  if (typeof location !== 'undefined' && ['/profile/sections', '/family', '/registrations', '/profile/member-details', '/data-requests'].some(path => location.pathname === path || location.pathname.startsWith(path + '/'))) return true
  const request = event?.request
  if (request && typeof request === 'object' && 'url' in request && typeof request.url === 'string') {
    try { const pathname = new URL(request.url, 'https://account.alive.org.tw').pathname; return ['/api/account/v1/me/family', '/api/operations/me/registrations', '/api/account/v1/member-details', '/api/account/v1/member-profile/', '/api/account/v1/dsr/downloads/', '/api/account/v1/dsr/transport-key'].some(path => pathname.startsWith(path)) } catch { return true }
  }
  return false
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[truncated]'
  if (typeof value === 'string') return sanitizeText(value)
  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item, depth + 1))
  if (!value || typeof value !== 'object') return value

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, memberPrivateFields.has(key) ? "[redacted-member-data]" : sanitizeValue(item, depth + 1)]),
  )
}

export function sanitizeSentryEvent(event: Record<string, unknown>): Record<string, unknown> {
  const sanitized = sanitizeValue(event) as Record<string, unknown>
  delete sanitized.user

  if ((sanitized.tags as Record<string, unknown> | undefined)?.api_failure) {
    // Caught API failures need request correlation, not UI text, route IDs or form data.
    delete sanitized.request
    delete sanitized.breadcrumbs
    delete sanitized.extra
    sanitized.transaction = (sanitized.tags as Record<string, unknown>).operation
    return sanitized
  }

  const request = event.request
  if (request && typeof request === 'object' && 'url' in request && typeof request.url === 'string') {
    try {
      const url = new URL(request.url)
      sanitized.request = { url: sanitizeText(`${url.origin}${url.pathname}`) }
    } catch {
      delete sanitized.request
    }
  } else {
    delete sanitized.request
  }

  return sanitized
}

export function recordRequestId(
  response: Response,
  addBreadcrumb: (breadcrumb: Breadcrumb) => void = addSentryBreadcrumb,
) {
  const value = response.headers.get('X-HHC-Request-ID')
  if (!value || !requestId.test(value)) return
  addBreadcrumb({ category: 'http.request_id', level: 'info', data: { request_id: value } })
}

export function initObservability() {
  if (isEmailCorrectionVerificationPath()) return
  if (sentryReady) return sentryReady
  const dsn = import.meta.env.VITE_SENTRY_DSN?.trim()
  if (!dsn) return

  sentryReady = import('@sentry/react').then((Sentry) => {
    if (isEmailCorrectionVerificationPath()) return undefined
    addSentryBreadcrumb = Sentry.addBreadcrumb
    Sentry.init({
      dsn,
      environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || import.meta.env.MODE,
      release: import.meta.env.VITE_SENTRY_RELEASE || undefined,
      sendDefaultPii: false,
      integrations: [Sentry.browserTracingIntegration({
        shouldCreateSpanForRequest: url => !url.includes('/api/account/v1/member-profile/passport-photo'),
      })],
      tracesSampleRate: 0.1,
      tracePropagationTargets: [/^\/api\/(?!account\/v1\/member-profile\/passport-photo)/, /^https:\/\/(?:www|account|admin)\.alive\.org\.tw\/api\/(?!account\/v1\/member-profile\/passport-photo)/],
      beforeSend: (event) => memberPrivateContext(event as unknown as Record<string, unknown>) ? null : sanitizeSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event,
      beforeSendTransaction: (event) => memberPrivateContext(event as unknown as Record<string, unknown>) ? null : sanitizeSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event,
      beforeBreadcrumb: (breadcrumb) => memberPrivateContext({ request: breadcrumb.data }) ? null : sanitizeValue(breadcrumb) as Breadcrumb,
    })
    return Sentry
  }).catch(() => undefined)
  return sentryReady
}

export function reportReactError(error: unknown, errorInfo: ErrorInfo) {
  void initObservability()?.then((Sentry) => {
    Sentry?.captureReactException(error, errorInfo, {
      mechanism: { handled: true, type: 'auto.function.react.error_handler' },
      captureContext: { contexts: { react: { componentStack: errorInfo.componentStack } } },
    })
  }).catch(() => {})
}


function safeErrorName(error: unknown) {
  const name = error && typeof error === 'object' && 'name' in error ? error.name : undefined
  return typeof name === 'string' && ['Error', 'TypeError', 'SyntaxError', 'TimeoutError', 'NetworkError', 'SecurityError'].includes(name) ? name : 'Error'
}

function accountEndpoint(input: RequestInfo | URL) {
  try {
    const path = new URL(input instanceof Request ? input.url : String(input), 'https://account.invalid').pathname
    switch (path) {
      case '/api/account/v1/csrf-token': return 'csrf'
      case '/api/account/v1/session/access-token': return 'access_token'
      case '/api/account/v1/refresh': return 'refresh'
      case '/api/account/v1/session': return 'session'
      case '/api/account/v1/session/logout': return 'logout'
      case '/api/account/v1/session/logout-all': return 'logout_all'
      case '/api/account/v1/oauth/token': return 'oauth_token'
      default: return 'unknown'
    }
  } catch { return 'unknown' }
}
