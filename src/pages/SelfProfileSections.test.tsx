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
async function save(name = 'Birth date and address') {
  await userEvent.click(within(screen.getByRole('region',{name})).getByRole('button',{name:'Save changes'}))
}

beforeEach(() => vi.stubGlobal('crypto', webcrypto))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function page({ self = true, photo = true, mfa = true, mixed = false, links = false, path = '/profile/member-details' } = {}) {
  const api: AuthApi = {
    family: {
      listMyFamilyRequests: vi.fn(), submitFamilyRequest: vi.fn(), listFamilyRequests: vi.fn(), reviewFamilyRequest: vi.fn(),
      listFamilyLinks: vi.fn().mockResolvedValue({items:[{state:'confirm',expiresAt:new Date(Date.now()+30_000).toISOString()}]}),
      changeFamilyLink: vi.fn(),
    },
    login: async () => ({access_token: 'test'}), refreshAccessToken: async () => 'test', logout: async () => ({}),
    me: async () => ({ id: owner, email: 'synthetic@example.test', mfa: { enabled: mfa } }),
    getAuthCapabilities: async () => ({ providers: [], registrationEnabled: false, memberDetailsEnabled: true,
      familyLinksEnabled: links, memberProfileEditEnabled: true, memberProfileSelfEnabled: self, memberPassportPhotoEnabled: photo }),
    memberTransportFetch: vi.fn().mockImplementation(async () => new Response(null, { status: 200 })),
  }
  const operations = { getMyAccess: vi.fn().mockResolvedValue({ memberDetailsEligible: true, responsibilities: [] }), listMyResources: vi.fn().mockResolvedValue([]) }
  const binding = vi.spyOn(MemberDetailsClient.prototype, 'binding', 'get').mockReturnValue(session)
  vi.spyOn(MemberDetailsClient.prototype, 'load').mockResolvedValue({
    details: { familyName: 'Synthetic', givenName: null, identityDocument: null, mobile: null, gender: null }, etag: 'v1',
  })
  vi.spyOn(MemberSubjectClient.prototype, 'binding', 'get').mockReturnValue(session)
  const subjects = vi.spyOn(MemberSubjectClient.prototype, 'subjects').mockResolvedValue(mixed ? [person,{kind:'child',subjectId:crypto.randomUUID()}] : [person])
  const read = vi.spyOn(MemberSectionClient.prototype, 'read').mockImplementation(async fields => fields === sectionFields.travel ? {etag:'v3',values:{passportNumber:'fixture',issuingCountry:'TW'}} : {etag:'v2',values:Object.create(null)})
  const patch = vi.spyOn(MemberSectionClient.prototype, 'patch').mockResolvedValue(receipt)
  const perform = vi.spyOn(PassportPhotoClient.prototype, 'perform').mockResolvedValue(undefined)
  render(<MemoryRouter initialEntries={[path]}><LocaleProvider><AuthProvider api={api} operationsApi={operations as never}>
    <App />
  </AuthProvider></LocaleProvider></MemoryRouter>)
  if (path !== '/profile') await screen.findByLabelText('Family name')
  return { binding, subjects, read, patch, perform }
}

it('keeps basic editing available without the self capability, even if the old pilot and photo flags are set', async () => {
  const {subjects} = await page({ self: false })
  expect(screen.getByRole('button', {name: 'Clear'})).toBeVisible()
  expect(screen.queryByLabelText('Passport number')).toBeNull()
  expect(screen.queryByText('Upload document')).toBeNull()
  expect(subjects).not.toHaveBeenCalled()
})

it('opens both cards for a signed-in member without an authenticator or pilot access', async () => {
  const {subjects,perform} = await page({mfa:false,path:'/profile/sections'})
  expect(await screen.findByLabelText('Address')).toBeVisible()
  expect(screen.getByText('Your details')).toBeVisible()
  expect(screen.getByText('Upload document')).toBeVisible()
  expect(document.querySelectorAll('.member-details-page .settings-card')).toHaveLength(2)
  expect(screen.queryByLabelText('Authenticator code')).toBeNull()
  expect(screen.queryByText(/pilot|sample data|mock passport|Enable MFA/i)).toBeNull()
  expect(subjects).toHaveBeenCalledWith(null,expect.any(AbortSignal),session)
  expect(perform).toHaveBeenCalledWith('status',null,expect.any(AbortSignal))
})

it.each(['/profile', '/profile/member-details'])('surfaces a pending family request at %s', async path => {
  await page({links:true, path})
  expect(await screen.findByRole('link',{ name: /Family members.*Invitation pending/ })).toHaveAttribute('href','/family')
})

it('rejects mixed subjects before reading or uploading additional data', async () => {
  const {read,perform} = await page({mixed:true})
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load/)
  expect(read).not.toHaveBeenCalled()
  expect(perform).not.toHaveBeenCalled()
})

it('preserves basic drafts while editing all text sections with the photo feature off', async () => {
  const {subjects,read,patch} = await page({photo:false})
  expect(screen.queryByText('Upload document')).toBeNull()
  await set('Given name','Unsaved')
  expect(read).toHaveBeenCalledWith(sectionFields.additional,expect.any(AbortSignal),null)
  await set('Birth date (YYYY-MM-DD)','2019-02-29')
  await save()
  expect(await screen.findByRole('alert')).toHaveTextContent('Birth date')
  expect(patch).not.toHaveBeenCalled()
  await set('Birth date (YYYY-MM-DD)','2020-02-29')
  await set('Address','Fixture')
  await save()
  await screen.findByText('Changes saved.')
  expect(patch).toHaveBeenLastCalledWith({birthDate:'2020-02-29',address:'Fixture'},'v2',expect.any(AbortSignal),null)
  await set('Contact name','Test')
  await set('Phone (+country code)','0900000000')
  await set('Relationship','Fixture')
  await save('Emergency contact')
  expect(patch).toHaveBeenLastCalledWith({emergencyName:'Test',emergencyMobile:'+886900000000',emergencyRelationship:'Fixture'},'v2',expect.any(AbortSignal),null)
  expect(read).toHaveBeenCalledWith(sectionFields.travel,expect.any(AbortSignal),null)
  for (const label of ['Passport surname','Passport given names','Nationality','Passport number','Expiry (YYYY-MM-DD)','Issuing country']) {
    expect(await screen.findByLabelText(label)).toBeVisible()
  }
  await userEvent.click(within(screen.getByRole('region',{name:'Passport details'})).getByRole('button',{name:'Clear this section'}))
  const dialog = await screen.findByRole('alertdialog')
  expect(patch).toHaveBeenCalledTimes(2)
  await userEvent.click(within(dialog).getByRole('button',{name:'Clear this section'}))
  expect(patch).toHaveBeenLastCalledWith(Object.fromEntries(sectionFields.travel.map(key=>[key,null])),'v3',expect.any(AbortSignal),null)
  expect(subjects).toHaveBeenCalledTimes(1)
  expect(await screen.findByLabelText('Given name')).toHaveValue('Unsaved')
})

it('restores the same-session draft across foreground switching, then discards it after a session change', async () => {
  const {binding} = await page()
  await set('Address','Short-lived draft')
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  expect(screen.queryByDisplayValue('Short-lived draft')).toBeNull()
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  expect(await screen.findByLabelText('Address')).toHaveValue('Short-lived draft')
  binding.mockReturnValue('b'.repeat(64))
  fireEvent(window,new Event('focus'))
  expect(await screen.findByLabelText('Family name')).toBeVisible()
  expect(screen.queryByDisplayValue('Short-lived draft')).toBeNull()
})

it('reapplies only user changes after a conflict and an explicit choice', async () => {
  const {read, patch} = await page()
  await set('Address','Saved draft')
  patch.mockRejectedValueOnce(new MemberDetailsError('conflict', 412))
  await save()
  read.mockResolvedValueOnce({etag: 'latest', values:{birthDate:'2020-01-01',address:'Concurrent'}})
  expect(patch).toHaveBeenCalledOnce()
  await click('Reload')
  await click('Keep my draft')
  expect(await screen.findByLabelText('Address')).toHaveValue('Saved draft')
  expect(screen.getByLabelText('Birth date (YYYY-MM-DD)')).toHaveValue('2020-01-01')
  await save()
  expect(patch).toHaveBeenLastCalledWith({address:'Saved draft'},'latest',expect.any(AbortSignal),null)
})

it('uses only the receipt to reconcile an uncertain write', async () => {
  const {patch} = await page()
  const reconcile = vi.spyOn(MemberSectionClient.prototype,'reconcile').mockResolvedValue(receipt)
  await set('Address','Draft')
  let pending = false
  vi.spyOn(MemberSectionClient.prototype,'hasPendingWrite','get').mockImplementation(() => pending)
  patch.mockImplementationOnce(async () => {
    pending = true
    throw new MemberDetailsError('unavailable', 503, true)
  })
  await save()
  await click('Check the last save')
  expect(patch).toHaveBeenCalledOnce()
  expect(reconcile).toHaveBeenCalledWith(expect.any(AbortSignal),null)
})

it('uses a retention notice for a lifetime photo instead of exposing an artificial end date', async () => {
  vi.spyOn(PassportPhotoClient.prototype,'status','get').mockReturnValue({version: crypto.randomUUID(), expiresAt: 253402300799})
  await page()
  expect(await screen.findByText(/retention policy/)).toBeVisible()
  expect(screen.queryByText(/9999/)).toBeNull()
})

it('keeps both native photo inputs across the camera handoff and drops them after 90 seconds', async () => {
  vi.spyOn(PassportPhotoClient.prototype,'status','get').mockReturnValue({version: crypto.randomUUID()})
  const {perform} = await page()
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
