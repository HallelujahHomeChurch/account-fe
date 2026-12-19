import { webcrypto } from 'node:crypto'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../App'
import { AuthProvider, type AuthApi } from '../auth/auth-context'
import { LocaleProvider } from '../i18n/locale-context'
import {
  FamilyContactClient, MemberDetailsClient, MemberDetailsError, MemberSectionClient, MemberSubjectClient,
  PassportPhotoClient, sectionFields, selfEmergencyFields, selfTravelFields,
} from '../lib/member-details'

const owner = crypto.randomUUID()
const person = { subjectId: crypto.randomUUID(), kind: 'self' as const }
const session = 'a'.repeat(64)
const receipt = { version: crypto.randomUUID(), operationId: crypto.randomUUID(), expiresAt: 1_900_000_000 }
const click = async (name: string) => userEvent.click(await screen.findByRole('button', { name }))
const set = async (name: string, value: string) => fireEvent.change(await screen.findByLabelText(name), { target: { value } })
async function save() {
  await click('Save personal details')
}

beforeEach(() => vi.stubGlobal('crypto', webcrypto))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function page({ self = true, photo = true, mfa = true, mixed = false, links = false, synced = false, relationship = '', travel = 'TW', path = '/profile/member-details' } = {}) {
  const linkId = crypto.randomUUID()
  const api: AuthApi = {
    family: {
      listMyFamilyRequests: vi.fn(), submitFamilyRequest: vi.fn(), listFamilyRequests: vi.fn(), reviewFamilyRequest: vi.fn(),
      searchFamily: vi.fn(), listFamilyLinks: vi.fn().mockResolvedValue({items:[{state:'linked',linkId,displayName:'Family A',relationship}, {linkId:crypto.randomUUID(),state:'confirm',expiresAt:new Date(Date.now()+30_000).toISOString()}]}),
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
  const read = vi.spyOn(MemberSectionClient.prototype, 'read').mockImplementation(async fields =>
    synced && fields === selfEmergencyFields ? {etag:'v3',values:{emergencyLinkId:linkId}} :
    fields === selfTravelFields ? (travel ? {etag:'v3',values:{passportNumber:'fixture',issuingCountry:travel}} : {etag:null,values:{}}) : {etag:'v2',values:Object.create(null)})
  const patch = vi.spyOn(MemberSectionClient.prototype, 'patch').mockResolvedValue(receipt)
  const saveBasic = vi.spyOn(MemberDetailsClient.prototype,'save').mockResolvedValue('new')
  const perform = vi.spyOn(PassportPhotoClient.prototype, 'perform').mockResolvedValue(undefined)
  render(<MemoryRouter initialEntries={[path]}><LocaleProvider><AuthProvider api={api} operationsApi={operations as never}>
    <App />
  </AuthProvider></LocaleProvider></MemoryRouter>)
  if (path !== '/profile') await screen.findByLabelText('Family name')
  return { operations, binding, subjects, read, patch, perform, saveBasic, linkId, family:api.family }
}

it.each([true, false])('exposes the full member form and navigation on mobile=%s', async mobile => {
  vi.spyOn(PassportPhotoClient.prototype, 'status', 'get').mockReturnValue({version: crypto.randomUUID()})
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: mobile && query === '(max-width: 767px)', media: query,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  }))
  await page({links:true})
  const nav = within(screen.getByRole('navigation', {name:'Account navigation'}))
  expect(nav.getAllByRole('link').slice(0,3).map(a => a.getAttribute('href')))
    .toEqual(['/profile', '/profile/member-details', '/security'])
  expect(nav.getByRole('link', {name:'Member details'})).toHaveAttribute('aria-current','page')
  const memberNav = nav.getByRole('link',{name:'Member details'})
  await waitFor(()=>expect(memberNav.querySelector('.family-inbox-count')).toHaveTextContent('1'))
  expect(memberNav).toHaveAccessibleDescription('Family members · 1')
  for (const anchor of ['personal', 'family', 'passport']) {
    expect(document.querySelector(`.member-jumps a[href="#${anchor}"]`)).toBeVisible()
    expect(document.getElementById(anchor)).toBeVisible()
  }
  for (const label of ['Family name', 'Given name', 'Address', 'Contact name', 'Relationship', 'Phone', 'Passport number']) {
    expect(await screen.findByLabelText(label)).toBeVisible()
  }
  expect(screen.getByRole('group', {name:'Birth date'})).toBeVisible()
  expect(screen.queryByRole('group', {name:'Date of issue'})).toBeNull()
  expect(screen.getByRole('group', {name:'Expiry date'})).toBeVisible()
  expect(document.querySelectorAll('.member-mobile-row')).toHaveLength(2)
  for (const field of ['identityDocument', 'mobile', 'passportName', 'passportAlias']) {
    expect(document.querySelector(`input[name="${field}"]`)).toBeVisible()
  }
  expect(screen.getByLabelText('Choose photo')).toBeInTheDocument()
  for (const name of [/Gender/, /Nationality/, /Issuing country/, /Save personal details/, /Save passport details/, /Choose photo/]) {
    expect(await screen.findByRole('button', {name})).toBeVisible()
  }
  expect(await screen.findByText('Family A')).toBeVisible()
  if (mobile) {
    expect(nav.getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['More','My account'])
    // Family is embedded and this account has no other optional actions.
    const more = nav.getByRole('button', {name:'More'})
    expect(more).toBeDisabled()
    expect(more).toHaveAccessibleDescription(/.+/)
    expect(screen.queryByRole('menuitem')).toBeNull()
  }
})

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
  expect(screen.getByRole('link', {name:'Personal details'})).toBeVisible()
  expect(screen.getByRole('link', {name:'Passport and documents'})).toBeVisible()
  expect(document.querySelectorAll('.member-details-page .settings-card')).toHaveLength(2)
  expect(screen.queryByLabelText('Authenticator code')).toBeNull()
  expect(screen.queryByText(/pilot|sample data|mock passport|Enable MFA/i)).toBeNull()
  expect(subjects).toHaveBeenCalledWith(null,expect.any(AbortSignal),session)
  expect(perform).toHaveBeenCalledWith('status',null,expect.any(AbortSignal))
})

it.each(['/profile', '/profile/member-details'])('surfaces a pending family request at %s', async path => {
  await page({links:true, path})
  expect(await screen.findByRole('link',{ name: path === '/profile' ? /Family members.*Invitation pending/ : /Family members.*1/ })).toHaveAttribute('href',path === '/profile' ? '/profile/member-details#family' : '#family')
})

it('rejects mixed subjects before reading or uploading additional data', async () => {
  const {read,perform,subjects} = await page({mixed:true,links:true})
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load/)
  expect(read).not.toHaveBeenCalled()
  expect(perform).not.toHaveBeenCalled()
  for (const id of ['personal','family','passport']) expect(document.getElementById(id)).toBeVisible()
  expect(screen.getByRole('button',{name:'Save personal details'})).toBeDisabled()
  expect(screen.queryByLabelText('Passport number')).toBeNull()
  await set('Family name','Draft')
  subjects.mockResolvedValue([person])
  fireEvent.click(within(screen.getByRole('alert')).getByRole('button'))
  expect(await screen.findByLabelText('Passport number')).toBeVisible()
  expect(screen.getByLabelText('Family name')).toHaveValue('Draft')
})

it('preserves basic drafts while editing all text sections with the photo feature off', async () => {
  const {subjects,read,patch,saveBasic} = await page({photo:false})
  expect(screen.queryByText('Upload document')).toBeNull()
  await set('Given name','Unsaved')
  expect(screen.getByLabelText('Given name')).toHaveValue('Unsaved')
  expect(read).toHaveBeenCalledWith(sectionFields.additional,expect.any(AbortSignal),null)
  expect(await screen.findByRole('group',{name:'Birth date'})).toBeVisible()
  const date = within(screen.getByRole('group',{name:'Birth date'}))
  for (const [unit, value] of [['year','2020'],['month','02'],['day','29']]) {
    await userEvent.type(date.getByRole('spinbutton',{name:new RegExp(unit,'i')}),value)
  }
  await set('Address','Fixture')
  await save()
  await screen.findByText(/Changes saved/)
  expect(patch).toHaveBeenLastCalledWith({birthDate:'2020-02-29',address:'Fixture'},'v2',expect.any(AbortSignal),null)
  await set('Contact name','Test')
  await set('Phone','0900000000')
  await set('Relationship','Fixture')
  await save()
  expect(saveBasic).toHaveBeenCalledOnce()
  expect(patch).toHaveBeenLastCalledWith({emergencyName:'Test',emergencyMobile:'+886900000000',emergencyRelationship:'Fixture'},'v2',expect.any(AbortSignal),null)
  expect(read).toHaveBeenCalledWith(selfTravelFields,expect.any(AbortSignal),null)
  for (const label of ['Name on passport','Also known as (optional)','Passport number']) {
    expect(await screen.findByLabelText(label)).toBeVisible()
  }
  expect(screen.getByRole('group',{name:'Expiry date'})).toBeVisible()
  expect(screen.getByText('Nationality')).toBeVisible()
  expect(screen.getByText('Issuing country')).toBeVisible()
  await userEvent.click(within(screen.getByRole('region',{name:'Passport details'})).getByRole('button',{name:'Clear Passport details'}))
  const dialog = await screen.findByRole('alertdialog')
  expect(patch).toHaveBeenCalledTimes(2)
  await userEvent.click(within(dialog).getByRole('button',{name:'Clear'}))
  expect(patch).toHaveBeenLastCalledWith(Object.fromEntries(selfTravelFields.map(key=>[key,null])),'v3',expect.any(AbortSignal),null)
  expect(subjects).toHaveBeenCalledTimes(1)
  expect(await screen.findByLabelText('Given name')).toHaveValue('Unsaved')
})

it('keeps the focused draft mounted during a visible recheck and hides it on lost eligibility', async () => {
  const {operations} = await page({links:true})
  const check = vi.spyOn(MemberDetailsClient.prototype,'sameSession').mockResolvedValue(true)
  await set('Passport number','Draft')
  const input = screen.getByLabelText('Passport number')
  input.focus()
  fireEvent(window,new Event('focus'))
  await waitFor(() => expect(check).toHaveBeenCalledOnce())
  expect(screen.getByLabelText('Passport number')).toBe(input)
  expect(input).toHaveFocus()
  expect(input).toHaveValue('Draft')
  expect(MemberDetailsClient.prototype.load).toHaveBeenCalledOnce()
  operations.getMyAccess.mockResolvedValue({memberDetailsEligible:false,responsibilities:[]})
  fireEvent(window,new Event('focus'))
  await waitFor(() => expect(input).not.toBeInTheDocument())
})

it('does not pull the user back to the family anchor on resume', async () => {
  await page({links:true,path:'/profile/member-details#family'})
  await waitFor(() => expect(document.getElementById('family')).toHaveFocus())
  const panel = document.querySelector<HTMLElement>('.account-content')!
  panel.scrollTop = 640
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  expect(screen.queryByLabelText('Family name')).toBeNull()
  panel.scrollTop = 0
  visible.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  await screen.findByLabelText('Family name')
  expect(panel.scrollTop).toBe(640)
  expect(document.getElementById('family')).not.toHaveFocus()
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
  await waitFor(() => expect(MemberDetailsClient.prototype.load).toHaveBeenCalledTimes(3))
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
  expect(screen.getByRole('group',{name:'Birth date'})).toHaveTextContent('2020')
  await save()
  expect(patch).toHaveBeenLastCalledWith({address:'Saved draft'},'latest',expect.any(AbortSignal),null)
})

it('uses only the receipt to reconcile an uncertain write', async () => {
  const {patch} = await page()
  const reconcile = vi.spyOn(MemberSectionClient.prototype,'reconcile').mockResolvedValue(receipt)
  await set('Address','Draft')
  const pending = new WeakSet<MemberSectionClient>()
  vi.spyOn(MemberSectionClient.prototype,'hasPendingWrite','get').mockImplementation(function(this:MemberSectionClient) {return pending.has(this)})
  patch.mockImplementationOnce(async function(this:MemberSectionClient) {
    pending.add(this)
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

it('keeps the single native photo input across the camera handoff and drops them after 90 seconds', async () => {
  vi.spyOn(PassportPhotoClient.prototype,'status','get').mockReturnValue({version: crypto.randomUUID()})
  const {perform} = await page()
  const fileInput = await screen.findByLabelText('Choose photo')
  expect(fileInput).toHaveAttribute('accept','image/*')
  expect(fileInput).not.toHaveAttribute('capture')
  expect(document.querySelectorAll('input[type=file]')).toHaveLength(1)
  expect(screen.queryByText(/pilot|mock passport|approved test/i)).toBeNull()
  const visibility = vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  expect(screen.queryByRole('button',{name:'Choose photo'})).toBeNull()
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  await waitFor(() => expect(screen.getByRole('button',{name:'Choose photo'})).toBeVisible())
  expect(screen.getByLabelText('Choose photo')).toBe(fileInput)
  vi.useFakeTimers()
  visibility.mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  await act(async () => { await vi.advanceTimersByTimeAsync(90_001) })
  expect(fileInput).not.toBeInTheDocument()
  expect(perform).toHaveBeenCalledOnce()
  vi.useRealTimers()
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  expect(await screen.findByLabelText('Passport number')).toBeVisible()
  expect(await screen.findByRole('button',{name:'Choose photo'})).toBeVisible()
  expect(perform).toHaveBeenCalledTimes(2)
})

it.each([true,false])('rechecks consent and saves only a reference, shared = %s', async allowed => {
  const {patch,linkId} = await page({links:true,path:'/family'})
  vi.spyOn(FamilyContactClient.prototype,'list').mockResolvedValue([{linkId,sharing:false,available:true}])
  const contact = {name:'Synthetic Member',mobile:'+886900000000'}
  const get = vi.spyOn(FamilyContactClient.prototype,'get').mockResolvedValueOnce(contact)
  if (allowed) get.mockResolvedValue(contact)
  else get.mockRejectedValue(new MemberDetailsError('revoked',403))
  await click('Choose family member')
  await click('Use contact')
  expect(await screen.findByText(contact.name)).toBeVisible()
  expect(screen.queryByLabelText('Contact name')).toBeNull()
  expect(patch).not.toHaveBeenCalled()
  await save()
  expect(get).toHaveBeenCalledTimes(2)
  if (allowed) expect(patch).toHaveBeenCalledWith({emergencyLinkId:linkId},'v2',expect.any(AbortSignal),null)
  else {
    expect(await screen.findByText(/This contact is unavailable/)).toBeVisible()
    expect(screen.queryByText(contact.name)).toBeNull()
    expect(patch).not.toHaveBeenCalled()
  }
})

it('defaults both new passport countries and writes nothing until a member saves', async () => {
  const {patch} = await page({travel:''})
  expect(await screen.findByRole('button',{name:/Nationality.*Taiwan/})).toBeVisible()
  expect(screen.getByRole('button',{name:/Issuing country.*Taiwan/})).toBeVisible()
  expect(screen.getByRole('button',{name:'Save personal details'})).toHaveTextContent('Save personal details')
  expect(screen.getByRole('button',{name:'Save passport details'})).toHaveTextContent('Save passport details')
  expect(screen.getByRole('button',{name:'Clear basic details only'})).toHaveTextContent(/^Clear$/)
  expect(patch).not.toHaveBeenCalled()
  await set('Passport number','EXAMPLE')
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportNumber:'EXAMPLE', issuingCountry:'TW', nationality:'TW'},null,expect.any(AbortSignal),null)
})

it('keeps the passport name in one input and only splits at an explicit comma when saving', async () => {
  const {patch} = await page()
  await set('Name on passport','VAN DER LIN YI-EN')
  await click('Save passport details')
  expect(patch).not.toHaveBeenCalled()
  await set('Name on passport','VAN DER LIN， YI-EN')
  await set('Also known as (optional)','LIN, ANN')
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportFamilyName:'VAN DER LIN', passportGivenName:'YI-EN', passportAlias:'LIN, ANN'},'v3',expect.any(AbortSignal),null)
})

it('keeps the selected family contact and passport draft through a brief background check', async () => {
  const {linkId,patch} = await page({links:true,relationship:'youngerSister'})
  vi.spyOn(FamilyContactClient.prototype,'list').mockResolvedValue([{linkId,sharing:false,available:true}])
  const get = vi.spyOn(FamilyContactClient.prototype,'get').mockResolvedValue({name:'林小安',mobile:'+886900000000'})
  await click('Choose family member')
  await click('Use contact')
  await screen.findByText('林小安')
  expect(screen.getAllByText('Younger sister').length).toBeGreaterThan(1)
  await set('Passport number','Draft')
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  expect(screen.queryByText('林小安')).toBeNull()
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  fireEvent(window,new Event('focus'))
  expect(await screen.findByLabelText('Passport number')).toHaveValue('Draft')
  expect(await screen.findByText('Family A')).toBeVisible()
  expect(await screen.findByText('林小安')).toBeVisible()
  await save()
  expect(get).toHaveBeenCalledTimes(3)
  expect(patch).toHaveBeenCalledWith({emergencyLinkId:linkId},'v2',expect.any(AbortSignal),null)
})

it('reloads all cards after page restoration without reusing an expired travel draft', async () => {
  const {subjects} = await page({links:true})
  await set('Passport number','Old draft')
  fireEvent(window, new PageTransitionEvent('pagehide', {persisted:true}))
  expect(screen.queryByDisplayValue('Old draft')).toBeNull()
  fireEvent(window, new PageTransitionEvent('pageshow', {persisted:true}))
  expect(await screen.findByLabelText('Passport number')).toHaveValue('fixture')
  expect(await screen.findByText('Family A')).toBeVisible()
  expect(subjects).toHaveBeenCalledTimes(2)
})

it('preserves a legacy country instead of replacing it on a different edit', async () => {
  const {patch} = await page({travel:'Legacy value'})
  expect(await screen.findByText('Legacy value')).toBeVisible()
  expect(screen.getByRole('button',{name:/Nationality/})).not.toHaveTextContent('Taiwan')
  await set('Passport number','EXAMPLE')
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportNumber:'EXAMPLE'},'v3',expect.any(AbortSignal),null)
})

it('retries only the conflicted part of a personal save', async () => {
  const {patch,saveBasic} = await page()
  await set('Given name','Update')
  await set('Address','Address update')
  patch.mockRejectedValueOnce(new MemberDetailsError('conflict',412))
  await save()
  await click('Reload')
  await click('Keep my draft')
  await save()
  expect(saveBasic).toHaveBeenCalledOnce()
  expect(patch).toHaveBeenCalledTimes(2)
})

it('switches to a blank, independent manual contact without copying family details', async () => {
  const {linkId,patch} = await page({links:true})
  vi.spyOn(FamilyContactClient.prototype,'list').mockResolvedValue([{linkId,sharing:false,available:true}])
  const get = vi.spyOn(FamilyContactClient.prototype,'get').mockResolvedValue({name:'Initial',mobile:'+886900000000'})
  await set('Relationship','Old')
  await click('Choose family member')
  await click('Use contact')
  await click('Replace contact')
  await click('Enter manually')
  expect(screen.getByLabelText('Relationship')).toHaveValue('')
  expect(screen.getByLabelText('Contact name')).toHaveValue('')
  expect(screen.getByLabelText('Phone')).toHaveValue('')
  await set('Contact name','Manual')
  await set('Phone','0900000001')
  await save()
  expect(get).toHaveBeenCalledTimes(1)
  expect(patch).toHaveBeenCalledWith({emergencyName:'Manual',emergencyMobile:'+886900000001'},'v2',expect.any(AbortSignal),null)
})

it('masks other drafts on a failed basic refresh and restores them in the same session', async () => {
  const {saveBasic} = await page()
  await set('Passport number','Retained draft')
  await set('Given name','Edit')
  saveBasic.mockRejectedValueOnce(new MemberDetailsError('conflict',412))
  await save()
  vi.mocked(MemberDetailsClient.prototype.load).mockRejectedValueOnce(new MemberDetailsError('unavailable',503))
  await click('Reload')
  await screen.findByRole('button',{name:'Reload'})
  expect(screen.queryByDisplayValue('Retained draft')).toBeNull()
  await click('Reload')
  expect(await screen.findByLabelText('Passport number')).toHaveValue('Retained draft')
})

it('does not replay the default issuer over a concurrent passport', async () => {
  const {read, patch} = await page({travel:''})
  await set('Passport number','EXAMPLE')
  patch.mockRejectedValueOnce(new MemberDetailsError('conflict',412))
  await click('Save passport details')
  read.mockResolvedValueOnce({etag:'latest', values:{issuingCountry:'JP'}})
  await click('Reload')
  await click('Keep my draft')
  expect(await screen.findByText('Japan',{selector:'span'})).toBeVisible()
  await click('Save passport details')
  expect(patch).toHaveBeenLastCalledWith({passportNumber:'EXAMPLE'},'latest',expect.any(AbortSignal),null)
})

it('offers only matching countries while searching, including TWN and foreign passports', async () => {
  const {patch} = await page({travel:''})
  await userEvent.click(await screen.findByRole('button',{name:/Issuing country/}))
  const input = await screen.findByRole('searchbox',{name:'Issuing country'})
  fireEvent.change(input,{target:{value:'TWN'}})
  expect(await screen.findByRole('option',{name:'Republic of China (Taiwan)'})).toBeVisible()
  fireEvent.change(input,{target:{value:'Japan'}})
  expect(screen.getAllByRole('option')).toHaveLength(1)
  await userEvent.click(screen.getByRole('option',{name:'Japan'}))
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({issuingCountry:'JP',nationality:'TW'},null,expect.any(AbortSignal),null)
})

it('respects an explicit blank nationality when saving a new passport', async () => {
  const {patch} = await page({travel:''})
  await userEvent.click(await screen.findByRole('button',{name:/Nationality/}))
  await userEvent.click(await screen.findByRole('option',{name:'Not provided'}))
  await set('Passport number','EXAMPLE')
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportNumber:'EXAMPLE',issuingCountry:'TW'},null,expect.any(AbortSignal),null)
})

it.each([false,true])('keeps explicit blanks on a new passport retry without erasing concurrent countries, concurrent = %s', async concurrent => {
  const {read,patch} = await page({travel:''})
  for (const name of [/Nationality/, /Issuing country/]) {
    await userEvent.click(await screen.findByRole('button',{name}))
    await userEvent.click(await screen.findByRole('option',{name:'Not provided'}))
  }
  await set('Passport number','EXAMPLE')
  patch.mockRejectedValueOnce(new MemberDetailsError('unavailable',503))
  await click('Save passport details')
  if (concurrent) read.mockResolvedValueOnce({etag:'new',values:{nationality:'JP',issuingCountry:'JP'}})
  await click('Reload')
  await click('Keep my draft')
  for (const name of [/Nationality/, /Issuing country/]) {
    const trigger = await screen.findByRole('button',{name})
    expect(trigger).toHaveTextContent(concurrent ? 'Japan' : 'Select a country')
  }
  await click('Save passport details')
  expect(patch).toHaveBeenLastCalledWith({passportNumber:'EXAMPLE'},concurrent ? 'new' : null,expect.any(AbortSignal),null)
})

it('reloads saved links with current details, masks a revoked source and can detach manually', async () => {
  const get = vi.spyOn(FamilyContactClient.prototype,'get').mockResolvedValue({name:'Latest',mobile:'+886900000001'})
  const {family,linkId,read,patch} = await page({links:true,synced:true,relationship:'other:Aunt'})
  await screen.findByText('Latest')
  expect(screen.getByText('+886900000001')).toBeVisible()
  get.mockResolvedValue({name:'New name',mobile:'+886900000002'})
  vi.mocked(family!.listFamilyLinks).mockResolvedValue({items:[
    {state:'linked',linkId,autoJoin:true,mutualAutoJoin:true,relationship:'mother'},
  ]})
  await click('Refresh contact')
  await screen.findByText('New name')
  expect(screen.getByText('+886900000002')).toBeVisible()
  expect(screen.getByText('Mother')).toBeVisible()
  read.mockResolvedValueOnce({etag:'v3',values:{emergencyLinkId:'unavailable'}})
  await click('Refresh contact')
  expect(await screen.findByText(/This contact is unavailable/)).toBeVisible()
  expect(screen.queryByText('New name')).toBeNull()
  expect(screen.queryByText('+886900000002')).toBeNull()
  expect(patch).not.toHaveBeenCalled()
  await click('Enter manually')
  await set('Contact name','Manual')
  await save()
  expect(patch).toHaveBeenCalledWith({emergencyLinkId:null,emergencyName:'Manual'},'v3',expect.any(AbortSignal),null)
})

it('keeps the linked contact and focus during a slow poll, then updates or masks it', async () => {
  const timers = vi.spyOn(window,'setInterval')
  const get = vi.spyOn(FamilyContactClient.prototype,'get').mockResolvedValue({name:'First',mobile:'+886900000001'})
  const {linkId,read,patch} = await page({links:true,synced:true})
  const original = await screen.findByText('First')
  const tick = () => act(async()=>{
    for (const [fn,delay] of timers.mock.calls) if (delay===60_000 && typeof fn==='function') fn()
  })
  const button = screen.getByRole('button',{name:'Refresh contact'})
  button.focus()
  let finish!: () => void
  read.mockImplementationOnce(()=>new Promise(resolve=>{
    finish = () => resolve({etag:'v3',values:{emergencyLinkId:linkId}})
  }))
  await tick()
  expect(original).toBeVisible()
  expect(button).toHaveFocus()
  await act(async()=>finish())
  expect(screen.getByText('First')).toBe(original)
  expect(button).toHaveFocus()
  get.mockResolvedValue({name:'Updated',mobile:'+886900000002'})
  await tick()
  expect(await screen.findByText('Updated')).toBeVisible()
  expect(button).toHaveFocus()
  read.mockResolvedValueOnce({etag:'v3',values:{emergencyLinkId:'unavailable'}})
  await tick()
  expect(await screen.findByText(/This contact is unavailable/)).toBeVisible()
  expect(screen.queryByText('Updated')).toBeNull()
  expect(patch).not.toHaveBeenCalled()
})

it('ignores a delayed background response after switching to a manual draft', async () => {
  const timers = vi.spyOn(window,'setInterval')
  vi.spyOn(FamilyContactClient.prototype,'get').mockResolvedValue({name:'Synced',mobile:'+886900000001'})
  const {read,patch} = await page({links:true,synced:true})
  await screen.findByText('Synced')
  let finish!: () => void
  read.mockImplementationOnce(()=>new Promise(resolve=>{
    finish = () => resolve({etag:'new',values:{emergencyLinkId:'unavailable'}})
  }))
  await act(async()=>{
    for (const [fn,delay] of timers.mock.calls) if (delay===60_000 && typeof fn==='function') fn()
  })
  await click('Enter manually')
  await set('Contact name','Draft')
  await act(async()=>finish())
  expect(screen.getByLabelText('Contact name')).toHaveValue('Draft')
  expect(screen.queryByText('Synced')).toBeNull()
  expect(patch).not.toHaveBeenCalled()
})
