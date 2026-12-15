import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LinePortal } from './bootstrap'

const context = 'b1b5953a-5158-4db3-b330-8bf12dbb9d34'
const path = '/liff/vehicle'
const original = location.href
afterEach(() => {
  history.replaceState(null, '', original)
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function start(query: string, init = async () => {}) {
  vi.stubEnv('VITE_BOOKING_TEST_VEHICLE_LIFF_ID', '123-test')
  history.replaceState(null, '', path + query)
  const sdk = { init: vi.fn(init), isLoggedIn: () => false, login: vi.fn(), getIDToken: vi.fn() }
  vi.stubGlobal('liff', sdk)
  render(<LinePortal profile="vehicle" />)
  return sdk
}

it.each(['', '?context=broken', '?context=' + context + '&context=' + context])(
  'avoids LINE login for an unusable vehicle link %s', async query => {
    const sdk = start(query)
    await screen.findByRole('alert')
    expect(sdk.login).not.toHaveBeenCalled()
    expect(sdk.getIDToken).not.toHaveBeenCalled()
    if (!query) expect(sdk.init).not.toHaveBeenCalled()
  },
)

it('allows the LIFF SDK to resolve the primary redirect before checking the booking context', async () => {
  const sdk = start('?liff.state=' + encodeURIComponent('?context=' + context), async () => {
    history.replaceState(null, '', path + '?context=' + context)
  })
  await waitFor(() => expect(sdk.login).toHaveBeenCalledWith({ redirectUri: location.href }))
  expect(sdk.init).toHaveBeenCalledWith({ liffId: '123-test' })
})
