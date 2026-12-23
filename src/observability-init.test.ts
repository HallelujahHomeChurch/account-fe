import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); vi.doUnmock('@sentry/react') })

it('retains the first failure while the SDK is loading', async () => {
  vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.test/1')
  const captureException = vi.fn()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  vi.doMock('@sentry/react', async () => { await pending; return { captureException, init: vi.fn(), addBreadcrumb: vi.fn(), browserTracingIntegration: vi.fn() } })
  const { reportApiFailure, initObservability } = await import('./observability')
  reportApiFailure({ operation: 'first.request', method: 'GET' }, 'network')
  expect(captureException).not.toHaveBeenCalled()
  release()
  await initObservability()
  expect(captureException).toHaveBeenCalledOnce()
})

it('preserves the request failure when SDK loading fails', async () => {
  vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.test/1')
  vi.doMock('@sentry/react', () => { throw new Error('SDK unavailable') })
  const { observeApiFetch, initObservability } = await import('./observability')
  const original = new TypeError('offline')
  await expect(observeApiFetch(async () => { throw original }, 'review')('/api/test')).rejects.toBe(original)
  await expect(initObservability()).resolves.toBeUndefined()
})

it('does not import the SDK without a DSN', async () => {
  vi.stubEnv('VITE_SENTRY_DSN', '')
  const factory = vi.fn(() => { throw new Error('must not load') })
  vi.doMock('@sentry/react', factory)
  const { observeApiFetch, initObservability } = await import('./observability')
  const response = new Response(null, { status: 503 })
  await expect(observeApiFetch(async () => response, 'review')('/api/test')).resolves.toBe(response)
  expect(initObservability()).toBeUndefined()
  expect(factory).not.toHaveBeenCalled()
})

it('drops private member page events, transactions and breadcrumbs', async () => {
 vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.test/1')
 const init = vi.fn()
 vi.doMock('@sentry/react', () => ({ init, captureException: vi.fn(), addBreadcrumb: vi.fn(), browserTracingIntegration: vi.fn() }))
 const { initObservability } = await import('./observability')
 await initObservability()
 const hooks = init.mock.calls[0][0]
 const original = location.pathname
 try {
  history.replaceState(null, '', '/profile/member-details')
  const event = { extra: { value: 'DO_NOT_CAPTURE_PRIVATE_SENTINEL' } }
  expect(hooks.beforeSend(event)).toBeNull()
  expect(hooks.beforeSendTransaction(event)).toBeNull()
  expect(hooks.beforeBreadcrumb({ message: 'DO_NOT_CAPTURE_PRIVATE_SENTINEL' })).toBeNull()
  history.replaceState(null, '', '/profile')
  expect(hooks.beforeSend({ request: { url: '/api/operations/me/registrations/query' } })).toBeNull()
  history.replaceState(null, '', '/registrations')
  expect(hooks.beforeSend(event)).toBeNull()
  expect(hooks.beforeSendTransaction(event)).toBeNull()
  expect(hooks.beforeBreadcrumb({ category: 'ui' })).toBeNull()
  history.replaceState(null, '', '/profile')
  const privateFields = Object.fromEntries(['imageBase64', 'passportName', 'passportFamilyName', 'passportGivenName', 'nationality', 'passportNumber', 'passportExpiry', 'issuingCountry', 'birthDate', 'address', 'emergencyName', 'emergencyMobile', 'emergencyRelationship'].map(k => [k, 'DO_NOT_CAPTURE_PRIVATE_SENTINEL']))
  expect(JSON.stringify(hooks.beforeSend({ extra: { data: privateFields } }))).not.toContain('DO_NOT_CAPTURE_PRIVATE_SENTINEL')
  expect(JSON.stringify(hooks.beforeBreadcrumb({ data: privateFields }))).not.toContain('DO_NOT_CAPTURE_PRIVATE_SENTINEL')
  const url = '/api/account/v1/member-profile/passport-photo'
  expect(hooks.beforeSend({ request: { url } })).toBeNull()
  expect(hooks.beforeBreadcrumb({ data: { url } })).toBeNull()
  expect(hooks.tracePropagationTargets.some((pattern: RegExp) => pattern.test(url))).toBe(false)
  expect(hooks.beforeSend({ request: { url: '/api/account/v1/member-profile/sections' } })).toBeNull()
  expect(hooks.beforeSend({ request: { url: '/api/account/v1/member-details' } })).toBeNull()
  expect(hooks.beforeSend({ request: { url: '/api/account/v1/dsr/downloads/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } })).toBeNull()
  history.replaceState(null, '', '/data-requests')
  expect(hooks.beforeSend({ extra: { data: 'synthetic-private-archive' } })).toBeNull()
  expect(hooks.beforeBreadcrumb({ category: 'ui' })).toBeNull()
  history.replaceState(null, '', '/profile')
 } finally { history.replaceState(null, '', original) }
})

it('keeps caught-error handling safe when the SDK cannot load', async () => {
  vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.test/1')
  vi.doMock('@sentry/react', () => { throw new Error('SDK unavailable') })
  const { reportReactError, initObservability } = await import('./observability')
  expect(() => reportReactError(new Error('render failed'), { componentStack: '\n    at Broken' })).not.toThrow()
  await expect(initObservability()).resolves.toBeUndefined()
})
