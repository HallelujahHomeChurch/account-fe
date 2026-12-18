import { webcrypto } from 'node:crypto'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../App'
import { AuthProvider, type AuthApi } from '../auth/auth-context'
import { LocaleProvider } from '../i18n/locale-context'
import {
  MemberDetailsClient, MemberDetailsError, MemberSectionClient, MemberSubjectClient,
  PassportPhotoClient, sectionFields,
} from '../lib/member-details'

const owner = crypto.randomUUID()
const person = { subjectId: crypto.randomUUID(), kind: 'self' as const }
const session = 'a'.repeat(64)
const receipt = { version: crypto.randomUUID(), operationId: crypto.randomUUID(), expiresAt: 1_900_000_000 }
const click = async (name: string) => userEvent.click(await screen.findByRole('button', { name }))
const set = async (name: string, value: string) => fireEvent.change(await screen.findByLabelText(name), { target: { value } })
async function step(name: string, code: string) {
  await set('Authenticator code', code)
  await click(name)
}

beforeEach(() => vi.stubGlobal('crypto', webcrypto))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function page({ self = true, photo = true, mfa = true, path = '/profile/member-details' } = {}) {
  const api: AuthApi = {
    login: async () => ({access_token: 'test'}), refreshAccessToken: async () => 'test', logout: async () => ({}),
    me: async () => ({ id: owner, email: 'synthetic@example.test', mfa: { enabled: mfa } }),
    getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false, memberDetailsEnabled: true,
      memberProfileEditEnabled: true, memberProfileSelfEnabled: self, memberPassportPhotoEnabled: photo }),
    memberTransportFetch: vi.fn().mockImplementation(async () => new Response(null, { status: 200 })),
  }
  const operations = { getMyAccess: vi.fn().mockResolvedValue({ memberDetailsEligible: true, responsibilities: [] }), listMyResources: vi.fn().mockResolvedValue([]) }
  const binding = vi.spyOn(MemberDetailsClient.prototype, 'binding', 'get').mockReturnValue(session)
  vi.spyOn(MemberDetailsClient.prototype, 'load').mockResolvedValue({
    details: { familyName: 'Synthetic', givenName: null, identityDocument: null, mobile: null, gender: null }, etag: 'v1',
  })
  vi.spyOn(MemberSubjectClient.prototype, 'binding', 'get').mockReturnValue(session)
  const subjects = vi.spyOn(MemberSubjectClient.prototype, 'subjects').mockResolvedValue([person])
  const read = vi.spyOn(MemberSectionClient.prototype, 'read').mockResolvedValue({ etag: 'v2', values: {} })
  const patch = vi.spyOn(MemberSectionClient.prototype, 'patch').mockResolvedValue(receipt)
  const perform = vi.spyOn(PassportPhotoClient.prototype, 'perform').mockResolvedValue(undefined)
  render(<MemoryRouter initialEntries={[path]}><LocaleProvider><AuthProvider api={api} operationsApi={operations as never}>
    <App />
  </AuthProvider></LocaleProvider></MemoryRouter>)
  await screen.findByLabelText('Family name')
  return { binding, subjects, read, patch, perform }
}

it('keeps basic editing available without the self capability, even if the old pilot and photo flags are set', async () => {
  const {subjects} = await page({ self: false })
  expect(screen.getByRole('button', {name: 'Clear'})).toBeVisible()
  expect(screen.queryByRole('button', {name: 'Passport details'})).toBeNull()
  expect(screen.queryByRole('button', {name: 'Passport photo'})).toBeNull()
  expect(subjects).not.toHaveBeenCalled()
})

it('uses only the member page, guides MFA setup and does not expose the pilot', async () => {
  const {subjects} = await page({mfa: false, path: '/profile/sections'})
  expect(screen.getByRole('button', {name:'Clear basic details only'})).toBeVisible()
  await click('Passport photo')
  expect(await screen.findByRole('link', {name:'Enable MFA'})).toHaveAttribute('href','/security#mfa')
  expect(screen.queryByText(/pilot|sample data|mock passport/i)).toBeNull()
  expect(subjects).not.toHaveBeenCalled()
})

it('only accepts a single self subject pinned to the basic session', async () => {
  const {subjects,read} = await page()
  subjects.mockResolvedValueOnce([person,{kind:'child',subjectId:crypto.randomUUID()}])
  await click('Emergency contact')
  await step('Verify my identity', '110001')
  expect(subjects).toHaveBeenCalledWith('110001',expect.any(AbortSignal),session)
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not verify/)
  expect(read).not.toHaveBeenCalled()
})

it('preserves basic drafts while editing all text sections with the photo feature off', async () => {
  const {subjects,read,patch} = await page({photo:false})
  expect(screen.queryByRole('button',{name:'Passport photo'})).toBeNull()
  await set('Given name','Unsaved')
  await click('Birth date and address')
  await step('Verify my identity','110001')
  await step('Read selected details','110002')
  expect(read).toHaveBeenCalledWith(sectionFields.additional,expect.any(AbortSignal),'110002')
  await set('Birth date (YYYY-MM-DD)','2019-02-29')
  await step('Save changes','110003')
  expect(await screen.findByRole('alert')).toHaveTextContent('Birth date')
  expect(patch).not.toHaveBeenCalled()
  await set('Birth date (YYYY-MM-DD)','2020-02-29')
  await set('Address','Fixture')
  await click('Save changes')
  await screen.findByText('Changes saved.')
  expect(patch).toHaveBeenLastCalledWith({birthDate:'2020-02-29',address:'Fixture'},'v2',expect.any(AbortSignal),'110003')
  await click('Emergency contact')
  await step('Read selected details','110004')
  await set('Contact name','Test')
  await set('Phone (+country code)','0900000000')
  await set('Relationship','Fixture')
  await step('Save changes','110005')
  expect(patch).toHaveBeenLastCalledWith({emergencyName:'Test',emergencyMobile:'+886900000000',emergencyRelationship:'Fixture'},'v2',expect.any(AbortSignal),'110005')
  await click('Passport details')
  read.mockResolvedValueOnce({etag:'v3',values:{passportNumber:'fixture',issuingCountry:'TW'}})
  await step('Read selected details','110006')
  expect(read).toHaveBeenLastCalledWith(sectionFields.travel,expect.any(AbortSignal),'110006')
  for (const label of ['Passport surname','Passport given names','Nationality','Passport number','Expiry (YYYY-MM-DD)','Issuing country']) {
    expect(await screen.findByLabelText(label)).toBeVisible()
  }
  await step('Clear this section','110007')
  const dialog = await screen.findByRole('alertdialog')
  expect(patch).toHaveBeenCalledTimes(2)
  await userEvent.click(within(dialog).getByRole('button',{name:'Clear this section'}))
  expect(patch).toHaveBeenLastCalledWith(Object.fromEntries(sectionFields.travel.map(key=>[key,null])),'v3',expect.any(AbortSignal),'110007')
  expect(subjects).toHaveBeenCalledTimes(1)
  await click('Basic details')
  expect(await screen.findByLabelText('Given name')).toHaveValue('Unsaved')
})

it('restores the same-session draft across authenticator switching, then discards it after a session change', async () => {
  const {binding} = await page()
  await click('Birth date and address')
  await step('Verify my identity','110001')
  await step('Read selected details','110002')
  await set('Address','Short-lived draft')
  await set('Authenticator code','110003')
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  expect(screen.queryByDisplayValue('Short-lived draft')).toBeNull()
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  expect(await screen.findByLabelText('Address')).toHaveValue('Short-lived draft')
  expect(screen.getByLabelText('Authenticator code')).toHaveValue('')
  vi.spyOn(window, 'confirm').mockReturnValue(false)
  await click('Basic details')
  expect(window.confirm).toHaveBeenCalled()
  binding.mockReturnValue('b'.repeat(64))
  fireEvent(window,new Event('focus'))
  expect(await screen.findByLabelText('Family name')).toBeVisible()
  expect(screen.queryByDisplayValue('Short-lived draft')).toBeNull()
})

it('reapplies only user changes after a conflict and an explicit choice', async () => {
  const {read, patch} = await page()
  await click('Birth date and address')
  await step('Verify my identity','110001')
  await step('Read selected details','110002')
  await set('Address','Saved draft')
  patch.mockRejectedValueOnce(new MemberDetailsError('conflict', 412))
  await step('Save changes','110003')
  read.mockResolvedValueOnce({etag: 'latest', values:{birthDate:'2020-01-01',address:'Concurrent'}})
  await step('Read selected details','110004')
  expect(patch).toHaveBeenCalledOnce()
  await click('Keep my draft')
  expect(await screen.findByLabelText('Address')).toHaveValue('Saved draft')
  expect(screen.getByLabelText('Birth date (YYYY-MM-DD)')).toHaveValue('2020-01-01')
  await step('Save changes','110005')
  expect(patch).toHaveBeenLastCalledWith({address:'Saved draft'},'latest',expect.any(AbortSignal),'110005')
})

it('uses only the receipt to reconcile an uncertain write', async () => {
  const {patch} = await page()
  const reconcile = vi.spyOn(MemberSectionClient.prototype,'reconcile').mockResolvedValue(receipt)
  await click('Birth date and address')
  await step('Verify my identity','110001')
  await step('Read selected details','110002')
  await set('Address','Draft')
  let pending = false
  vi.spyOn(MemberSectionClient.prototype,'hasPendingWrite','get').mockImplementation(() => pending)
  patch.mockImplementationOnce(async () => {
    pending = true
    throw new MemberDetailsError('unavailable', 503, true)
  })
  await step('Save changes','110003')
  await step('Check the last save','110004')
  expect(patch).toHaveBeenCalledOnce()
  expect(reconcile).toHaveBeenCalledWith(expect.any(AbortSignal),'110004')
})

it('uses a retention notice for a lifetime photo instead of exposing an artificial end date', async () => {
  await page()
  await click('Passport photo')
  await step('Verify my identity','110001')
  vi.spyOn(PassportPhotoClient.prototype,'status','get').mockReturnValue({version: crypto.randomUUID(), expiresAt: 253402300799})
  await step('Check photo status','110002')
  expect(await screen.findByText(/retention policy/)).toBeVisible()
  expect(screen.queryByText(/9999/)).toBeNull()
})

it('keeps both native photo inputs across the camera handoff and drops them after 90 seconds', async () => {
  const {perform} = await page()
  await click('Passport photo')
  await step('Verify my identity','110001')
  vi.spyOn(PassportPhotoClient.prototype,'status','get').mockReturnValue({version: crypto.randomUUID()})
  await step('Check photo status','110002')
  const fileInput = await screen.findByLabelText('Choose photo')
  const camera = document.querySelector('input[capture="environment"]')
  expect(camera).not.toBeNull()
  expect(screen.queryByText(/pilot|mock passport|approved test/i)).toBeNull()
  const visibility = vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  expect(screen.queryByRole('button',{name:'Take photo'})).toBeNull()
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  await waitFor(() => expect(screen.getByRole('button',{name:'Take photo'})).toBeVisible())
  expect(screen.getByLabelText('Choose photo')).toBe(fileInput)
  expect(document.querySelector('input[capture="environment"]')).toBe(camera)
  vi.useFakeTimers()
  visibility.mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  await act(async () => { await vi.advanceTimersByTimeAsync(90_001) })
  expect(document.querySelector('input[capture]')).toBeNull()
  expect(perform).toHaveBeenCalledOnce()
})
