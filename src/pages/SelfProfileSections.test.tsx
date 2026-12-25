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
const openTab = async (name: string | RegExp) => userEvent.click(await screen.findByRole('link', { name }))
const set = async (name: string, value: string) => fireEvent.change(await screen.findByLabelText(name), { target: { value } })
async function save() {
  await click('Save personal details')
}

beforeEach(() => vi.stubGlobal('crypto', webcrypto))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function page({ self = true, mobile = null as string | null, photo = true, mfa = true, mixed = false, links = false, discoverable = false as boolean | null, synced = false, relationship = '', travel = 'TW', travelNames = {} as Record<string, string>, path = '/profile/member-details' } = {}) {
  const linkId = crypto.randomUUID()
  const api: AuthApi = {
    family: {
      listMyFamilyRequests: vi.fn(), submitFamilyRequest: vi.fn(), listFamilyRequests: vi.fn(), reviewFamilyRequest: vi.fn(),
      searchFamily: vi.fn(), listFamilyLinks: vi.fn().mockResolvedValue({discoverable: discoverable ?? undefined,items:[{state:'linked',linkId,displayName:'Family A',relationship}, {linkId:crypto.randomUUID(),state:'confirm',expiresAt:new Date(Date.now()+30_000).toISOString()}]}),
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
    details: { familyName: 'Synthetic', givenName: null, identityDocument: null, mobile, gender: null }, etag: 'v1',
  })
  vi.spyOn(MemberSubjectClient.prototype, 'binding', 'get').mockReturnValue(session)
  vi.spyOn(MemberSubjectClient.prototype, 'supportsPassportName', 'get').mockReturnValue(true)
  const subjects = vi.spyOn(MemberSubjectClient.prototype, 'subjects').mockResolvedValue(mixed ? [person,{kind:'child',subjectId:crypto.randomUUID()}] : [person])
  const written = new Map<readonly string[],Record<string,string>>()
  const read = vi.spyOn(MemberSectionClient.prototype, 'read').mockImplementation(async fields =>
    written.has(fields) ? {etag:'"'+receipt.version+'"',values:written.get(fields)!} :
    synced && fields === selfEmergencyFields ? {etag:'v3',values:{emergencyLinkId:linkId}} :
    fields === selfTravelFields ? (travel ? {etag:'v3',values:{passportNumber:'fixture',issuingCountry:travel,...travelNames}} : {etag:null,values:{}}) : {etag:'v2',values:Object.create(null)})
  const patch = vi.spyOn(MemberSectionClient.prototype, 'patch').mockImplementation(async changes => {
    const fields = [sectionFields.additional,selfTravelFields,selfEmergencyFields].find(keys => Object.keys(changes).every(key => keys.includes(key)))!
    const values:Record<string,string> = {...written.get(fields)}
    for (const [key,value] of Object.entries(changes)) {
      if (value === null) delete values[key]
      else values[key] = value
    }
    written.set(fields,values)
    return receipt
  })
  const saveBasic = vi.spyOn(MemberDetailsClient.prototype,'save').mockResolvedValue('new')
  const perform = vi.spyOn(PassportPhotoClient.prototype, 'perform').mockResolvedValue(undefined)
  render(<MemoryRouter initialEntries={[path]}><LocaleProvider><AuthProvider api={api} operationsApi={operations as never}>
    <App />
  </AuthProvider></LocaleProvider></MemoryRouter>)
  if (path !== '/profile') await screen.findByLabelText('Family name')
  return { operations, binding, subjects, read, patch, perform, saveBasic, linkId, family:api.family }
}

it('waits for every changed section to be verified and shows one personal save toast', async () => {
  const {read, patch, saveBasic} = await page()
  await set('Given name','Draft')
  await set('Address','Street')
  await set('Contact name','Test')
  let finish!: () => void
  read.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({etag:'"'+receipt.version+'"',values:{address:'Street'}})
  }))
  await save()
  await waitFor(() => expect(screen.getByRole('list', {name:'Save results'})).toHaveTextContent(/Saved.*Saving.*Saved/))
  expect(document.querySelector('.hhc-toast')).toBeNull()
  await act(async () => finish())
  expect((await screen.findByText('Saved')).closest('[role=status]')).toHaveClass('hhc-toast--success')
  expect(document.querySelectorAll('.hhc-toast')).toHaveLength(1)
  expect(screen.queryByRole('list', {name:'Save results'})).toBeNull()
  expect(screen.queryByText(/Changes saved|Member details saved/)).toBeNull()
  expect(saveBasic).toHaveBeenCalledOnce()
  expect(patch).toHaveBeenCalledTimes(2)
  await set('Address','Other')
  expect(screen.queryByText('Saved')).toBeNull()
})

it('keeps personal fields mounted and locked while verifying both section receipts', async () => {
  const {read, patch} = await page({links:true})
  await set('Address','Street')
  await set('Contact name','Test')
  await set('Phone','+886900000001')
  const address = screen.getByLabelText('Address')
  const birth = screen.getByRole('group',{name:'Birth date'})
  const contact = screen.getByLabelText('Contact name')
  const phone = screen.getByLabelText('Phone')
  const finish: Array<() => void> = []
  read.mockImplementation(fields => new Promise(resolve => {
    const values: Record<string,string> = fields === sectionFields.additional ? {address:'Street'} :
      {emergencyName:'Test',emergencyMobile:'+886900000001'}
    finish.push(() => resolve({etag:'"'+receipt.version+'"',values}))
  }))
  await save()
  await waitFor(() => expect(finish).toHaveLength(2))
  for (const field of [address, contact, phone]) {
    expect(field).toBeVisible()
    expect(field).toBeDisabled()
  }
  expect(address).toHaveValue('Street')
  expect(contact).toHaveValue('Test')
  expect(phone).toHaveValue('+886900000001')
  expect(birth).toBeVisible()
  expect(screen.getByRole('button',{name:'Choose family member'})).toBeDisabled()
  expect(screen.getByRole('button',{name:'Save personal details'})).toBeDisabled()
  fireEvent.submit(address.closest('form')!)
  expect(document.querySelector('.hhc-toast')).toBeNull()
  await act(async () => finish.forEach(resolve => resolve()))
  await screen.findByText('Saved')
  expect(screen.getByLabelText('Address')).toBe(address)
  expect(screen.getByRole('group',{name:'Birth date'})).toBe(birth)
  expect(screen.getByLabelText('Contact name')).toBe(contact)
  expect(screen.getByLabelText('Phone')).toBe(phone)
  expect(patch).toHaveBeenCalledTimes(2)
})

it('keeps a pending save separate from edits in an untouched section', async () => {
  const {saveBasic, patch} = await page()
  let finish!: () => void
  saveBasic.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve('new') }))
  await set('Given name','Draft')
  await save()
  await set('Contact name','Unsaved')
  await act(async () => finish())
  expect(await screen.findByText('Saved')).toHaveTextContent('Personal details')
  expect(screen.getByLabelText('Contact name')).toHaveValue('Unsaved')
  expect(patch).not.toHaveBeenCalled()
  expect(screen.getByRole('button', {name:'Save personal details'})).toBeEnabled()
})

it('keeps an overlapping passport success and personal failure distinguishable', async () => {
  const {saveBasic} = await page()
  let fail!: () => void
  saveBasic.mockImplementationOnce(() => new Promise((_, reject) => {
    fail = () => reject(new MemberDetailsError('unavailable', 503, false))
  }))
  await set('Given name','Draft')
  await save()
  await openTab('Passport and documents')
  await set('Passport number','Draft')
  await click('Save passport details')
  expect(await screen.findByText('Saved')).toHaveTextContent('Passport details')
  await act(async () => fail())
  expect(await screen.findByText('Save failed')).toHaveTextContent('Personal details')
  expect(document.querySelectorAll('.hhc-toast')).toHaveLength(2)
  await set('Passport number','Other')
  expect(screen.queryByText('Saved')).toBeNull()
  expect(screen.getByText('Save failed')).toBeVisible()
})

it('waits for the passport receipt version before showing a separate toast', async () => {
  const {read, patch, saveBasic} = await page()
  await set('Given name','Unsaved')
  await openTab('Passport and documents')
  await set('Passport number','Draft')
  let finish!: () => void
  read.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({etag:'"'+receipt.version+'"',values:{passportNumber:'Draft'}})
  }))
  const number = screen.getByLabelText('Passport number')
  const pending = new WeakSet<MemberSectionClient>()
  vi.spyOn(MemberSectionClient.prototype,'hasPendingWrite','get').mockImplementation(function(this:MemberSectionClient) {return pending.has(this)})
  let acknowledge!: () => void
  patch.mockImplementationOnce(function(this:MemberSectionClient) {
    pending.add(this)
    return new Promise(resolve => {
      acknowledge = () => { pending.delete(this); resolve(receipt) }
    })
  })
  await click('Save passport details')
  await set('Given name','Updated while saving')
  expect(number).toBeVisible()
  expect(number).toBeDisabled()
  expect(screen.queryByRole('button',{name:'Check the last save'})).toBeNull()
  await act(async () => acknowledge())
  await waitFor(() => expect(finish).toBeDefined())
  expect(number).toBeVisible()
  expect(number).toHaveValue('Draft')
  expect(number).toBeDisabled()
  expect(screen.getByRole('button',{name:'Save passport details'})).toBeDisabled()
  expect(screen.getByRole('button',{name:'Clear passport details'})).toBeDisabled()
  expect(document.querySelector('.hhc-toast')).toBeNull()
  await act(async () => finish())
  expect(await screen.findByText('Saved')).toHaveClass('hhc-toast__message')
  expect(screen.getByLabelText('Passport number')).toBe(number)
  expect(number).toBeEnabled()
  expect(patch).toHaveBeenCalledOnce()
  expect(screen.queryByText(/Changes saved/)).toBeNull()
  expect(saveBasic).not.toHaveBeenCalled()
})

it('keeps unsaved profile sections masked through a temporary permission outage, then restores after verification', async () => {
  const {operations} = await page()
  await set('Family name','Basic draft')
  await set('Address','Address draft')
  await set('Passport number','Passport draft')
  operations.getMyAccess.mockRejectedValueOnce(new Error('offline'))
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  const retry = await screen.findByRole('button',{name:'Reload'})
  expect(screen.queryByDisplayValue('Address draft')).toBeNull()
  expect(screen.queryByDisplayValue('Passport draft')).toBeNull()
  await userEvent.click(retry)
  expect(await screen.findByLabelText('Family name')).toHaveValue('Basic draft')
  expect(await screen.findByLabelText('Address')).toHaveValue('Address draft')
  expect(await screen.findByLabelText('Passport number')).toHaveValue('Passport draft')
})

it('preserves a basic draft during extended foreground work before a brief app switch', async () => {
  await page()
  await set('Given name','Still here')
  const now = Date.now()
  vi.spyOn(Date,'now').mockReturnValue(now + 301000)
  const visibility = vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  expect(await screen.findByLabelText('Given name')).toHaveValue('Still here')
})

it.each([true,false])('expires drafts while verifying the session after returning at 89 seconds (self = %s)', async self => {
  await page({self})
  await set('Given name','Sensitive')
  let now = Date.now()
  vi.spyOn(Date,'now').mockImplementation(() => now)
  const visibility = vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  now += 89_000
  vi.mocked(MemberDetailsClient.prototype.load).mockImplementationOnce(async () => {
    now += 2_000
    return {details:null,etag:null}
  })
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  expect(await screen.findByLabelText('Given name')).toHaveValue('')
  expect(screen.getByText(/unsaved changes expired/i)).toBeVisible()
})

it('drops unsaved values and explains the timeout even when background timers were suspended', async () => {
  await page()
  await set('Given name','Sensitive')
  await set('Address','Sensitive address')
  const now = Date.now()
  const visibility = vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  vi.spyOn(Date,'now').mockReturnValue(now + 91000)
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  expect(await screen.findByLabelText('Given name')).toHaveValue('')
  expect(await screen.findByLabelText('Address')).toHaveValue('')
  expect(screen.getByText(/unsaved changes expired/i)).toBeVisible()
})

it('keeps the other successful result while checking a basic write with no receipt', async () => {
  const {saveBasic, patch} = await page()
  await set('Given name','Draft')
  await set('Address','Street')
  saveBasic.mockRejectedValueOnce(new MemberDetailsError('unavailable',503,true))
  await save()
  expect(document.querySelector('.hhc-toast')).toBeNull()
  await click('Reload')
  const summary = await screen.findByRole('list', {name:'Save results'})
  expect(summary).toHaveTextContent(/Basic details.*Check the result.*Address.*Saved/i)
  expect(saveBasic).toHaveBeenCalledOnce()
  expect(patch).toHaveBeenCalledOnce()
})

it('resolves a basic save interrupted before dispatch without losing the address receipt', async () => {
  const {saveBasic, patch} = await page()
  await set('Given name','Draft')
  await set('Address','Street')
  saveBasic.mockImplementationOnce((_fields,_etag,signal) => new Promise((_,reject) =>
    signal.addEventListener('abort', () => reject(signal.reason))))
  await save()
  await waitFor(() => expect(screen.getByRole('list', {name:'Save results'})).toHaveTextContent(/Saving.*Address.*Saved/i))
  const visibility = vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  expect(await screen.findByLabelText('Given name')).toHaveValue('Draft')
  expect(screen.getByRole('list', {name:'Save results'})).toHaveTextContent(/Not saved.*Address.*Saved/i)
  expect(saveBasic).toHaveBeenCalledOnce()
  expect(patch).toHaveBeenCalledOnce()
})

it('reports saved and conflicting parts of one submission together without repeating writes', async () => {
  const {patch, saveBasic} = await page()
  await set('Given name','Draft')
  await set('Address','Street')
  patch.mockRejectedValueOnce(new MemberDetailsError('conflict',412))
  await save()
  const summary = await screen.findByRole('list', {name:'Save results'})
  expect(summary).toHaveTextContent(/Basic details.*Saved/i)
  expect(summary).toHaveTextContent(/Birth date.*Address.*Conflict/i)
  expect((await screen.findByText('Some changes were not saved')).closest('[role=status]')).toHaveClass('hhc-toast--warning')
  expect(saveBasic).toHaveBeenCalledOnce()
  expect(patch).toHaveBeenCalledOnce()
})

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
  const memberNav = nav.getByRole('link',{name:'Member profile'})
  expect(memberNav).toHaveAttribute('aria-current','page')
  await waitFor(()=>expect(memberNav.querySelector('.family-inbox-count')).toHaveTextContent('1'))
  expect(memberNav).toHaveAccessibleDescription('Family members · 1')
  for (const anchor of ['personal', 'family', 'passport']) {
    expect(document.querySelector(`.member-jumps a[href="#${anchor}"]`)).toBeVisible()
  }
  expect(document.getElementById('personal')).toBeVisible()
  expect(document.getElementById('family')).not.toBeVisible()
  expect(document.getElementById('passport')).not.toBeVisible()
  for (const label of ['Family name', 'Given name', 'Address', 'Contact name', 'Relationship', 'Phone']) {
    expect(await screen.findByLabelText(label)).toBeVisible()
  }
  expect(screen.getByRole('group', {name:'Birth date'})).toBeVisible()
  expect(screen.queryByRole('group', {name:'Date of issue'})).toBeNull()
  expect(document.querySelectorAll('.hhc-phone')).toHaveLength(2)
  for (const field of ['identityDocument', 'mobile']) {
    expect(document.querySelector(`input[name="${field}"]`)).toBeVisible()
  }
  for (const name of [/Gender/, /Save personal details/]) {
    expect(await screen.findByRole('button', {name})).toBeVisible()
  }
  await openTab(/Family members/)
  expect(document.getElementById('family')).toBeVisible()
  expect(await screen.findByText('Family A')).toBeVisible()
  await openTab('Passport and documents')
  expect(document.getElementById('passport')).toBeVisible()
  expect(await screen.findByLabelText('Passport number')).toBeVisible()
  expect(screen.getByRole('group', {name:'Expiry date'})).toBeVisible()
  for (const field of ['passportFamilyName', 'passportGivenName', 'passportAlias']) {
    expect(document.querySelector(`input[name="${field}"]`)).toBeVisible()
  }
  expect(screen.getByLabelText('Choose photo')).toBeInTheDocument()
  for (const name of [/Nationality/, /Issuing country/, /Save passport details/, /Choose photo/]) {
    expect(await screen.findByRole('button', {name})).toBeVisible()
  }
  if (mobile) {
    expect(nav.getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['My account'])
    expect(nav.queryByRole('button', {name:'More'})).toBeNull()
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

it('keeps pending invitations linked to the family card on the member page', async () => {
  await page({links:true})
  expect(await screen.findByRole('link',{name:/Family members.*1/})).toHaveAttribute('href','#family')
})

it.each([false,true])('retains discovery (%s) without a duplicate family link in personalization', async discoverable => {
  await page({links:true, path:'/profile', discoverable})
  const control = await screen.findByRole('switch', {name:'Allow other members to find me'}, {timeout: 3000})
  expect(control).toBeEnabled()
  if (discoverable) expect(control).toBeChecked()
  else expect(control).not.toBeChecked()
  const card = control.closest('.hhc-card')!
  expect(within(card as HTMLElement).queryByRole('link', {name:/Family members/})).toBeNull()
  expect(card.querySelector('.settings-row:empty')).toBeNull()
})

it('keeps the discovery retry when the privacy setting is missing', async () => {
  const {family} = await page({links:true, path:'/profile', discoverable:null})
  expect(await screen.findByText(/Allow other members to find me ·/)).toBeVisible()
  vi.mocked(family!.listFamilyLinks).mockResolvedValue({items:[],discoverable:true})
  await click('Reload')
  expect(await screen.findByRole('switch', {name:'Allow other members to find me'}, {timeout: 3000})).toBeChecked()
})

it('rejects mixed subjects before reading or uploading additional data', async () => {
  const {read,perform,subjects} = await page({mixed:true,links:true})
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load/)
  expect(read).not.toHaveBeenCalled()
  expect(perform).not.toHaveBeenCalled()
  expect(document.getElementById('personal')).toBeVisible()
  expect(screen.getByRole('button',{name:'Save personal details'})).toBeDisabled()
  expect(screen.queryByLabelText('Passport number')).toBeNull()
  await set('Family name','Draft')
  subjects.mockResolvedValue([person])
  fireEvent.click(within(screen.getByRole('alert')).getByRole('button'))
  await openTab('Passport and documents')
  expect(await screen.findByLabelText('Passport number')).toBeVisible()
  await openTab('Personal details')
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
  await screen.findByText('Saved')
  expect(patch).toHaveBeenLastCalledWith({birthDate:'2020-02-29',address:'Fixture'},'v2',expect.any(AbortSignal),null)
  await set('Contact name','Test')
  await set('Phone','+886900000000')
  await set('Relationship','Fixture')
  await save()
  expect(saveBasic).toHaveBeenCalledOnce()
  expect(patch).toHaveBeenLastCalledWith({emergencyName:'Test',emergencyMobile:'+886900000000',emergencyRelationship:'Fixture'},'v2',expect.any(AbortSignal),null)
  expect(read).toHaveBeenCalledWith(selfTravelFields,expect.any(AbortSignal),null)
  await openTab('Passport and documents')
  for (const label of ['Passport surname','Passport given names','Also known as (optional)','Passport number']) {
    expect(await screen.findByLabelText(label)).toBeVisible()
  }
  expect(screen.getByRole('group',{name:'Expiry date'})).toBeVisible()
  expect(screen.getByText('Nationality')).toBeVisible()
  expect(screen.getByText('Issuing country')).toBeVisible()
  await click('Clear passport details')
  const dialog = await screen.findByRole('dialog', {name:'Clear passport fields?'})
  expect(patch).toHaveBeenCalledTimes(2)
  await userEvent.click(within(dialog).getByRole('button',{name:'Clear fields'}))
  expect(patch).toHaveBeenLastCalledWith(Object.fromEntries(selfTravelFields.map(key=>[key,null])),'v3',expect.any(AbortSignal),null)
  expect(subjects).toHaveBeenCalledTimes(1)
  await openTab('Personal details')
  expect(await screen.findByLabelText('Given name')).toHaveValue('Unsaved')
})

it.each(['before submit', 'during write', 'across acknowledgment', 'changed session'])(
  'checks visible focus %s without replaying a phone edit', async timing => {
    const { saveBasic } = await page({ mobile: '+886934058626' })
    let verify!: (valid: boolean) => void
    let acknowledge!: (etag: string) => void
    const check = vi.spyOn(MemberDetailsClient.prototype, 'sameSession')
      .mockImplementation(() => new Promise<boolean>(resolve => { verify = resolve }))
    saveBasic.mockImplementationOnce(function(this: MemberDetailsClient) {
      this.onDispatch?.()
      return new Promise<string>(resolve => { acknowledge = resolve })
    })
    const input = await screen.findByLabelText<HTMLInputElement>('Mobile number')
    const edited = input.value.slice(0, -1) + '7'
    fireEvent.change(input, { target: { value: edited } })
    const focus = async () => {
      fireEvent(window, new Event('focus'))
      await waitFor(() => expect(check).toHaveBeenCalledOnce())
    }
    if (timing === 'before submit') await focus()
    await save()
    const [body, , signal] = saveBasic.mock.calls[0]
    expect(body.mobile).toBe('+886934058627')
    if (timing !== 'before submit') await focus()
    if (timing === 'across acknowledgment') await act(async () => acknowledge('v2'))
    await act(async () => verify(timing !== 'changed session'))
    if (timing !== 'across acknowledgment') await act(async () => acknowledge('v2'))
    expect(saveBasic).toHaveBeenCalledOnce()
    if (timing === 'changed session') {
      expect(signal.aborted).toBe(true)
      expect(input).not.toBeInTheDocument()
      expect(screen.queryByText('Saved')).toBeNull()
      return
    }
    expect(signal.aborted).toBe(false)
    expect(await screen.findByText('Saved')).toHaveClass('hhc-toast__message')
    expect(screen.getByLabelText('Mobile number')).toBe(input)
    expect(input).toHaveValue(edited)
    expect(MemberDetailsClient.prototype.load).toHaveBeenCalledOnce()
  },
)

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
  const {patch,read} = await page()
  let finish!: () => void
  const reconcile = vi.spyOn(MemberSectionClient.prototype,'reconcile')
    .mockRejectedValueOnce(new MemberDetailsError('unavailable',503))
    .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(receipt) }))
  await set('Address','Draft')
  const pending = new WeakSet<MemberSectionClient>()
  vi.spyOn(MemberSectionClient.prototype,'hasPendingWrite','get').mockImplementation(function(this:MemberSectionClient) {return pending.has(this)})
  patch.mockImplementationOnce(async function(this:MemberSectionClient) {
    pending.add(this)
    throw new MemberDetailsError('unavailable', 503, true)
  })
  await set('Given name','Profile')
  read.mockClear()
  await save()
  await click('Check the last save')
  expect(screen.queryByLabelText('Address')).toBeNull()
  expect(read).not.toHaveBeenCalled()
  read.mockResolvedValueOnce({etag:'"'+receipt.version+'"',values:{address:'Draft'}})
  await click('Check the last save')
  expect(screen.queryByLabelText('Address')).toBeNull()
  expect(screen.getByRole('button',{name:'Check the last save'})).toBeDisabled()
  await act(async () => finish())
  expect(await screen.findByLabelText('Address')).toHaveValue('Draft')
  expect(screen.getByRole('list',{name:'Save results'})).toHaveTextContent(/Birth date.*Saved/)
  expect(document.querySelector('.hhc-toast')).toBeNull()
  expect(patch).toHaveBeenCalledOnce()
  expect(reconcile).toHaveBeenCalledTimes(2)
  expect(reconcile).toHaveBeenCalledWith(expect.any(AbortSignal),null)
})

it('uses a retention notice for a lifetime photo instead of exposing an artificial end date', async () => {
  vi.spyOn(PassportPhotoClient.prototype,'status','get').mockReturnValue({version: crypto.randomUUID(), expiresAt: 253402300799})
  await page({path:'/profile/member-details#passport'})
  expect(await screen.findByText('Photo saved.')).toBeVisible()
  expect(await screen.findByText(/retention policy/)).toBeVisible()
  expect(screen.queryByText(/9999/)).toBeNull()
})

it('keeps the single native photo input across the camera handoff and drops them after 90 seconds', async () => {
  vi.spyOn(PassportPhotoClient.prototype,'status','get').mockReturnValue({version: crypto.randomUUID()})
  const {perform} = await page({path:'/profile/member-details#passport'})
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
  expect(document.getElementById('family')).toBeVisible()
  await openTab('Personal details')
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
  // When saved, the reloaded link is independently authorized again.
  expect(get).toHaveBeenCalledTimes(allowed ? 3 : 2)
  if (allowed) expect(patch).toHaveBeenCalledWith({emergencyLinkId:linkId},'v2',expect.any(AbortSignal),null)
  else {
    expect(await screen.findByText(/This contact is unavailable/)).toBeVisible()
    expect(screen.queryByText(contact.name)).toBeNull()
    expect(patch).not.toHaveBeenCalled()
  }
})

it('leaves new passport countries empty and omits both on a number-only save', async () => {
  const {patch} = await page({travel:''})
  expect(screen.getByRole('button',{name:'Save personal details'})).toHaveTextContent('Save personal details')
  expect(screen.getByRole('button',{name:'Clear basic details only'})).toHaveTextContent(/^Clear$/)
  await openTab('Passport and documents')
  expect(await screen.findByRole('button',{name:/Nationality.*Select a country/})).toBeVisible()
  expect(screen.getByRole('button',{name:/Issuing country.*Select a country/})).toBeVisible()
  expect(screen.getByRole('button',{name:'Save passport details'})).toBeDisabled()
  expect(patch).not.toHaveBeenCalled()
  await set('Passport number','EXAMPLE')
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportNumber:'EXAMPLE'},null,expect.any(AbortSignal),null)
})

it.each(["D'ANGELO", 'YI-EN', 'TWO  NAMES'])('saves the printed passport parts as one patch', async given => {
  const {patch} = await page({travelNames:{passportFamilyName:'VAN DER LIN',passportGivenName:'ANNA'},path:'/profile/member-details#passport'})
  expect(await screen.findByLabelText('Passport surname')).toHaveValue('VAN DER LIN')
  expect(screen.getByLabelText('Passport given names')).toHaveValue('ANNA')
  await set('Passport given names',given)
  await set('Also known as (optional)','LIN, ANN')
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportName:`VAN DER LIN ${given}`,passportFamilyName:'VAN DER LIN',
    passportGivenName:given,passportAlias:'LIN, ANN'},'v3',expect.any(AbortSignal),null)
  await waitFor(() => expect(screen.getByLabelText('Passport given names')).toHaveValue(given))
})

it('does not promote a partial legacy name until the member confirms it', async () => {
  const {patch} = await page({travelNames:{passportGivenName:'SOLO'},path:'/profile/member-details#passport'})
  expect(await screen.findByLabelText('Passport given names')).toHaveValue('SOLO')
  expect(screen.getByRole('button',{name:'Save passport details'})).toBeDisabled()
  const confirm = screen.getByRole('checkbox',{name:'I checked the passport and confirm the surname is left blank'})
  await userEvent.click(confirm)
  await set('Passport given names','SOLO NAME')
  expect(confirm).not.toBeChecked()
  await click('Save passport details')
  expect(patch).not.toHaveBeenCalled()
  await userEvent.click(confirm)
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportName:'SOLO NAME',passportFamilyName:null, passportGivenName:null},'v3',expect.any(AbortSignal),null)
})

it('leaves name and alias untouched on an unrelated change', async () => {
  const {patch} = await page({travelNames:{passportName:'LIN  ANN',passportAlias:'OTHER'},path:'/profile/member-details#passport'})
  expect(await screen.findByText(/The saved passport name has no separate fields/)).toBeVisible()
  expect(screen.queryByText('LIN  ANN',{normalizer:value=>value})).toBeNull()
  expect(screen.queryByLabelText('Name on passport')).toBeNull()
  expect(screen.getByLabelText('Passport surname')).toHaveValue('')
  expect(screen.getByLabelText('Passport given names')).toHaveValue('')
  await set('Passport number','OTHER')
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportNumber:'OTHER'},'v3',expect.any(AbortSignal),null)
})

it('keeps the selected family contact and passport draft through a brief background check', async () => {
  const {linkId,patch} = await page({links:true,relationship:'youngerSister'})
  vi.spyOn(FamilyContactClient.prototype,'list').mockResolvedValue([{linkId,sharing:false,available:true}])
  const get = vi.spyOn(FamilyContactClient.prototype,'get').mockResolvedValue({name:'林小安',mobile:'+886900000000'})
  await click('Choose family member')
  await click('Use contact')
  await screen.findByText('林小安')
  expect(screen.getAllByText('Younger sister').length).toBeGreaterThan(1)
  await openTab('Passport and documents')
  await set('Passport number','Draft')
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  expect(screen.queryByText('林小安')).toBeNull()
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  fireEvent(window,new Event('focus'))
  expect(await screen.findByLabelText('Passport number')).toHaveValue('Draft')
  await openTab(/Family members/)
  expect(await screen.findByText('Family A')).toBeVisible()
  await openTab('Personal details')
  expect(await screen.findByText('林小安')).toBeVisible()
  await save()
  expect(get).toHaveBeenCalledTimes(4)
  expect(patch).toHaveBeenCalledWith({emergencyLinkId:linkId},'v2',expect.any(AbortSignal),null)
})

it('reloads all cards after page restoration without reusing an expired travel draft', async () => {
  const {subjects} = await page({links:true,path:'/profile/member-details#passport'})
  await set('Passport number','Old draft')
  fireEvent(window, new PageTransitionEvent('pagehide', {persisted:true}))
  expect(screen.queryByDisplayValue('Old draft')).toBeNull()
  fireEvent(window, new PageTransitionEvent('pageshow', {persisted:true}))
  expect(await screen.findByLabelText('Passport number')).toHaveValue('fixture')
  await openTab(/Family members/)
  expect(await screen.findByText('Family A')).toBeVisible()
  expect(subjects).toHaveBeenCalledTimes(2)
})

it('preserves a legacy country instead of replacing it on a different edit', async () => {
  const {patch} = await page({travel:'Legacy value',path:'/profile/member-details#passport'})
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
  await set('Phone','+886900000001')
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

it('does not replay an empty issuer over a concurrent passport', async () => {
  const {read, patch} = await page({travel:'',path:'/profile/member-details#passport'})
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
  const {patch} = await page({travel:'',path:'/profile/member-details#passport'})
  await userEvent.click(await screen.findByRole('button',{name:/Issuing country/}))
  const input = await screen.findByRole('searchbox',{name:'Issuing country'})
  fireEvent.change(input,{target:{value:'TWN'}})
  expect(await screen.findByRole('option',{name:'Republic of China'})).toBeVisible()
  fireEvent.change(input,{target:{value:'Japan'}})
  expect(screen.getAllByRole('option')).toHaveLength(1)
  await userEvent.click(screen.getByRole('option',{name:'Japan'}))
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({issuingCountry:'JP'},null,expect.any(AbortSignal),null)
})

it('respects an explicit blank nationality when saving a new passport', async () => {
  const {patch} = await page({travel:'',path:'/profile/member-details#passport'})
  await userEvent.click(await screen.findByRole('button',{name:/Nationality/}))
  await userEvent.click(await screen.findByRole('option',{name:'Not provided'}))
  await set('Passport number','EXAMPLE')
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportNumber:'EXAMPLE'},null,expect.any(AbortSignal),null)
})

it.each([false,true])('keeps explicit blanks on a new passport retry without erasing concurrent countries, concurrent = %s', async concurrent => {
  const {read,patch} = await page({travel:'',path:'/profile/member-details#passport'})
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

it('preserves unsaved passport fields when a section clear conflicts', async () => {
  const {patch} = await page({path:'/profile/member-details#passport'})
  await set('Passport number','Unsaved')
  await set('Passport given names','NOT YET SAVED')
  await userEvent.click(screen.getByRole('checkbox',{name:'I checked the passport and confirm the surname is left blank'}))
  patch.mockRejectedValueOnce(new MemberDetailsError('conflict',412))
  await click('Clear passport details')
  await userEvent.click(within(await screen.findByRole('dialog', {name:'Clear passport fields?'})).getByRole('button',{name:'Clear fields'}))
  await click('Reload')
  await click('Keep my draft')
  expect(screen.getByLabelText('Passport number')).toHaveValue('Unsaved')
  expect(screen.getByLabelText('Passport surname')).toHaveValue('')
  expect(screen.getByLabelText('Passport given names')).toHaveValue('NOT YET SAVED')
  expect(screen.getByRole('checkbox',{name:'I checked the passport and confirm the surname is left blank'})).toBeChecked()
  expect(patch).toHaveBeenCalledOnce()
})

it('compares the receipt to the reloaded passport version before confirming a save', async () => {
  const {read,patch} = await page({path:'/profile/member-details#passport'})
  await set('Passport number','Draft')
  read.mockResolvedValueOnce({etag:'other',values:{passportNumber:'Newer'}})
  await click('Save passport details')
  expect(await screen.findByRole('button',{name:'Keep my draft'})).toBeVisible()
  expect(screen.queryByText(/Changes saved/)).toBeNull()
  expect(screen.queryByText('Saved')).toBeNull()
  await click('Use latest details')
  expect(screen.getByLabelText('Passport number')).toHaveValue('Newer')
  expect(patch).toHaveBeenCalledOnce()
})

it('checks the original receipt version again on reload after a failed readback', async () => {
  const {read,patch} = await page({path:'/profile/member-details#passport'})
  await set('Passport number','Draft')
  read.mockRejectedValueOnce(new MemberDetailsError('unavailable',503))
  await click('Save passport details')
  expect(await screen.findByRole('button',{name:'Reload'})).toBeVisible()
  expect(screen.queryByText(/Changes saved/)).toBeNull()
  expect(screen.queryByText('Saved')).toBeNull()
  read.mockResolvedValueOnce({etag:'"'+receipt.version+'"',values:{passportNumber:'Draft'}})
  await click('Reload')
  expect(await screen.findByText(/Passport details.*Changes saved/)).toBeVisible()
  expect(document.querySelector('.hhc-toast')).toBeNull()
  expect(screen.getByLabelText('Passport number')).toHaveValue('Draft')
  expect(patch).toHaveBeenCalledOnce()
})

it('saves explicitly selected Taiwan nationality without an issuer', async () => {
  const {patch} = await page({travel:'',path:'/profile/member-details#passport'})
  await userEvent.click(await screen.findByRole('button',{name:/Nationality/}))
  await userEvent.click(await screen.findByRole('option',{name:'Republic of China'}))
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({nationality:'TW'},null,expect.any(AbortSignal),null)
})

it('blocks an impossible manually entered emergency number before any personal writes', async () => {
  const {patch,saveBasic} = await page()
  await set('Given name','Other')
  await set('Phone','+886912')
  await save()
  expect(screen.getByLabelText('Phone')).toHaveAttribute('aria-invalid','true')
  expect(saveBasic).not.toHaveBeenCalled()
  expect(patch).not.toHaveBeenCalled()
})

it('keeps explicit manual blanks when applying a scan and only fills untouched fields', async () => {
  vi.spyOn(PassportPhotoClient.prototype,'status','get').mockReturnValue({version:crypto.randomUUID()})
  const {patch} = await page({path:'/profile/member-details#passport'})
  const source = new File(['synthetic'],'test.jpg',{type:'image/jpeg'})
  vi.spyOn(await import('../lib/prepare-passport-photo'),'preparePassportPhoto').mockResolvedValue(source)
  vi.spyOn(await import('../lib/passport-scan'),'scanPassport').mockResolvedValue({
    number:'AUTOFILL',family:'EXAMPLE',given:'NAME',expiry:'2030-10-10',nationality:'JP',
  })
  await set('Passport number','')
  await userEvent.click(await screen.findByRole('button',{name:/Nationality/}))
  await userEvent.click(await screen.findByRole('option',{name:'Not provided'}))
  await userEvent.upload(await screen.findByLabelText('Choose photo'),source)
  const use=await screen.findByRole('button',{name:'Use suggested values'})
  expect(screen.getByLabelText('Passport surname')).toHaveValue('')
  await userEvent.click(use)
  expect(screen.getByLabelText('Passport surname')).toHaveValue('EXAMPLE')
  expect(screen.getByLabelText('Passport given names')).toHaveValue('NAME')
  expect(screen.getByLabelText('Passport number')).toHaveValue('')
  expect(screen.getByRole('button',{name:/Nationality/})).not.toHaveTextContent('Japan')
  expect(patch).not.toHaveBeenCalled()
})

it('preserves a conflict after a receipt readback fails and a later reload finds a newer version', async () => {
  const {read,patch} = await page()
  await set('Address','Draft')
  await set('Given name','Profile')
  read.mockRejectedValueOnce(new MemberDetailsError('unavailable',503))
  await save()
  await screen.findByRole('button',{name:'Reload'})
  expect(screen.getByRole('list',{name:'Save results'})).toHaveTextContent(/Check the result before retrying/)
  read.mockResolvedValueOnce({etag:'newer',values:{address:'Elsewhere'}})
  await click('Reload')
  await click('Keep my draft')
  expect(screen.getByLabelText('Address')).toHaveValue('Draft')
  expect(patch).toHaveBeenCalledOnce()
})

it('waits for the basic write before applying a scan', async () => {
  vi.spyOn(PassportPhotoClient.prototype,'status','get').mockReturnValue({version:crypto.randomUUID()})
  const {saveBasic} = await page()
  const source = new File(['synthetic'],'test.jpg',{type:'image/jpeg'})
  vi.spyOn(await import('../lib/prepare-passport-photo'),'preparePassportPhoto').mockResolvedValue(source)
  vi.spyOn(await import('../lib/passport-scan'),'scanPassport').mockResolvedValue({
    number:'AUTOFILL',family:'EXAMPLE',given:'NAME',expiry:'2030-10-10',gender:'female',
  })
  let finish!: (value:string) => void
  saveBasic.mockReturnValueOnce(new Promise(resolve => { finish=resolve }))
  await set('Given name','New')
  await save()
  await openTab('Passport and documents')
  await userEvent.upload(await screen.findByLabelText('Choose photo'),source)
  expect(await screen.findByText(/Waiting for the form/)).toBeVisible()
  expect(screen.getByLabelText('Passport surname')).toHaveValue('')
  await act(async () => finish('new'))
  await click('Use suggested values')
  expect(screen.getByLabelText('Passport surname')).toHaveValue('EXAMPLE')
})

it('explains that an unshared family contact was not saved', async () => {
  const {patch,linkId} = await page({links:true})
  vi.spyOn(FamilyContactClient.prototype,'list').mockResolvedValue([{linkId,sharing:false,available:true}])
  vi.spyOn(FamilyContactClient.prototype,'get').mockResolvedValueOnce({name:'Test',mobile:'+886900000001'}).mockRejectedValue(new Error())
  await click('Choose family member')
  await click('Use contact')
  await save()
  expect(await screen.findByText(/Emergency contact was not updated/i)).toBeVisible()
  expect(patch).not.toHaveBeenCalled()
})

it('saves a chosen nationality without writing an unselected issuer', async () => {
  const {patch} = await page({travel:'',path:'/profile/member-details#passport'})
  await userEvent.click(await screen.findByRole('button',{name:/Nationality/}))
  fireEvent.change(await screen.findByRole('searchbox',{name:'Nationality'}),{target:{value:'Japan'}})
  await userEvent.click(await screen.findByRole('option',{name:'Japan'}))
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({nationality:'JP'},null,expect.any(AbortSignal),null)
})

it.each([true,false])('requires an explicit source choice after a family contact supersedes a manual draft, keep manual=%s', async keep => {
  vi.spyOn(FamilyContactClient.prototype,'get').mockResolvedValue({name:'Family source',mobile:'+886900000001'})
  const {linkId, read, patch} = await page({links:true})
  await set('Contact name','My draft')
  read.mockResolvedValueOnce({etag:'newer',values:{emergencyLinkId:linkId}})
  await save()
  expect(await screen.findByText(/currently set to sync with a family member/i)).toBeVisible()
  expect(screen.queryByRole('button',{name:'Keep my draft'})).toBeNull()
  expect(patch).toHaveBeenCalledOnce()
  if (keep) {
    await click('Switch to manual entry and keep my draft')
    expect(screen.getByLabelText('Contact name')).toHaveValue('My draft')
    expect(screen.getByText(/saving will stop syncing/i)).toBeVisible()
    expect(patch).toHaveBeenCalledOnce()
    await save()
    expect(patch).toHaveBeenLastCalledWith({emergencyName:'My draft',emergencyLinkId:null},'newer',expect.any(AbortSignal),null)
  } else {
    await click('Use latest details')
    expect(await screen.findByText('Family source')).toBeVisible()
    expect(screen.getByRole('button',{name:'Save personal details'})).toBeDisabled()
    expect(patch).toHaveBeenCalledOnce()
  }
})

async function passportScanner(travel: string, travelNames: Record<string,string> = {}) {
  vi.spyOn(PassportPhotoClient.prototype,'status','get').mockReturnValue({version:crypto.randomUUID()})
  const {patch} = await page({travel,travelNames,path:'/profile/member-details#passport'})
  vi.spyOn(await import('../lib/prepare-passport-photo'),'preparePassportPhoto').mockImplementation(async file => file)
  const scan = vi.spyOn(await import('../lib/passport-scan'),'scanPassport')
  const upload = async (name:string) => userEvent.upload(await screen.findByLabelText('Choose photo'),new File(['fixture'],name,{type:'image/jpeg'}))
  const clear = async () => {
    await click('Clear passport details')
    await userEvent.click(within(await screen.findByRole('dialog', {name:'Clear passport fields?'})).getByRole('button',{name:'Clear fields'}))
    expect(await screen.findByLabelText('Passport number')).toHaveValue('')
  }
  return {scan,upload,clear,patch}
}

it('accepts a new scan after saving and clearing the entire passport, including previously manual fields',async () => {
  const {scan,upload,clear,patch} = await passportScanner('')
  scan.mockResolvedValueOnce({number:'FIRST',family:'FIRST',given:'NAME',expiry:'2030-01-01'})
    .mockResolvedValueOnce({number:'SECOND',family:'SECOND',given:'NAME',expiry:'2031-01-01'})
  await upload('first.jpg')
  await click('Use suggested values')
  await set('Passport number','MANUAL')
  await click('Save passport details')
  await clear()
  await upload('second.jpg')
  await click('Use suggested values')
  expect(screen.getByLabelText('Passport number')).toHaveValue('SECOND')
  expect(screen.getByLabelText('Passport surname')).toHaveValue('SECOND')
  expect(screen.getByLabelText('Passport given names')).toHaveValue('NAME')
  expect(patch).toHaveBeenCalledTimes(2)
})

it.each(['save','clear'])('discards a delayed passport scan after the user chooses to %s', async action => {
  const {scan,upload,clear,patch} = await passportScanner('TW')
  let finish!: () => void
  scan.mockImplementationOnce(()=>new Promise(resolve => {
    finish=()=>resolve({number:'LATE',family:'LATE',given:'NAME',expiry:'2030-01-01'})
  }))
  await upload('late.jpg')
  await waitFor(()=>expect(finish).toBeDefined())
  if (action==='clear') await clear()
  else {
    await set('Passport number','NEW')
    await click('Save passport details')
    await screen.findByText('Saved')
  }
  await act(async()=>finish())
  expect(screen.getByLabelText('Passport surname')).toHaveValue('')
  expect(screen.getByLabelText('Passport number')).toHaveValue(action==='clear'?'':'NEW')
  expect(patch).toHaveBeenCalledOnce()
})


it('finishes a basic clear interrupted before dispatch when there was no basic draft', async () => {
  const {patch} = await page()
  await set('Address','Street')
  await save()
  await waitFor(() => expect(screen.getByRole('button',{name:'Clear basic details only'})).toBeEnabled())
  const remove = vi.spyOn(MemberDetailsClient.prototype,'remove').mockImplementationOnce((_etag,signal) =>
    new Promise((_,reject) => signal.addEventListener('abort', () => reject(signal.reason))))
  await click('Clear basic details only')
  await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button',{name:'Clear'}))
  expect(remove).toHaveBeenCalledOnce()
  const visibility = vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  expect(await screen.findByLabelText('Family name')).toHaveValue('Synthetic')
  expect(screen.getByRole('list', {name:'Save results'})).toHaveTextContent(/Not saved.*Address.*Saved/i)
  expect(remove).toHaveBeenCalledOnce()
  expect(patch).toHaveBeenCalledOnce()
})

async function savedPhotoPage(travel = 'TW', remainingMs?: () => number) {
  let status: PassportPhotoClient['status'] = {version:'photo-before',expiresAt:253402300799,remainingMs}
  vi.spyOn(PassportPhotoClient.prototype,'status','get').mockImplementation(() => status)
  const {perform, patch} = await page({travel,path:'/profile/member-details#passport'})
  await screen.findByRole('button',{name:'Preview'})
  perform.mockImplementation(async action => {
    if (action === 'delete') status = {version:'photo-after'}
    return undefined
  })
  const actions = () => perform.mock.calls.map(([action]) => action)
  return {patch,perform,actions,changeStatus:(value:PassportPhotoClient['status']) => {status=value}}
}

it('requires a choice and deletes only the photo, keeping unsaved passport edits', async () => {
  const {actions, patch} = await savedPhotoPage()
  expect(screen.queryByRole('button',{name:'Delete photo'})).toBeNull()
  await set('Passport number','Draft')
  await click('Clear passport details')
  const dialog = within(await screen.findByRole('dialog',{name:'Clear passport details'}))
  expect(dialog.getByRole('button',{name:'Clear'})).toBeDisabled()
  expect(dialog.getAllByRole('radio').every(input => !(input as HTMLInputElement).checked)).toBe(true)
  await userEvent.click(dialog.getByRole('radio',{name:/Delete only/}))
  expect(dialog.getByText(/unsaved changes will be kept/)).toBeVisible()
  expect(dialog.getByRole('button',{name:'Delete photo'})).toHaveAccessibleDescription(/unsaved changes will be kept/)
  await userEvent.dblClick(dialog.getByRole('button',{name:'Delete photo'}))
  expect(await screen.findByText('No current photo.')).toBeVisible()
  expect(screen.getByLabelText('Passport number')).toHaveValue('Draft')
  expect(actions()).toEqual(['status','delete'])
  expect(patch).not.toHaveBeenCalled()
  await click('Clear passport details')
  expect(await screen.findByRole('dialog',{name:'Clear passport fields?'})).toHaveTextContent(/unsaved changes/)
  expect(screen.getByRole('button',{name:'Clear fields'})).toHaveAccessibleDescription(/unsaved changes/)
})

it('clears only the seven stored fields and keeps the saved photo available', async () => {
  const {actions, patch} = await savedPhotoPage()
  await set('Passport number','Draft')
  await click('Clear passport details')
  await userEvent.click(await screen.findByRole('radio',{name:/Clear only/}))
  expect(screen.getByRole('dialog')).toHaveTextContent(/unsaved changes/)
  await click('Clear fields')
  await waitFor(() => expect(screen.getByLabelText('Passport number')).toHaveValue(''))
  expect(patch).toHaveBeenCalledExactlyOnceWith(Object.fromEntries(selfTravelFields.map(key=>[key,null])),'v3',expect.any(AbortSignal),null)
  expect(screen.getByRole('button',{name:'Preview'})).toBeEnabled()
  expect(actions()).toEqual(['status'])
  await click('Clear passport details')
  expect(await screen.findByRole('dialog',{name:'Delete passport photo?'})).toBeVisible()
})

it('hides the clear action for empty countries and unsaved input, but exposes it for saved nationality alone', async () => {
  await page({travel:'',photo:false,path:'/profile/member-details#passport'})
  expect(await screen.findByLabelText('Passport number')).toBeVisible()
  expect(screen.queryByRole('button',{name:'Clear passport details'})).toBeNull()
  await set('Passport number','draft')
  expect(screen.queryByRole('button',{name:'Clear passport details'})).toBeNull()
  await set('Passport number','')
  expect(screen.getByRole('button',{name:'Save passport details'})).toBeDisabled()
  await userEvent.click(screen.getByRole('button',{name:/Nationality/}))
  await userEvent.click(await screen.findByRole('option',{name:'Malaysia'}))
  await click('Save passport details')
  await screen.findByText('Saved')
  await click('Clear passport details')
  expect(await screen.findByRole('dialog',{name:'Clear passport fields?'})).toBeVisible()
})

it.each(['escape','cancel','background','expired'])('discards the selected deletion without writing on %s', async event => {
  const {actions, patch, changeStatus} = await savedPhotoPage()
  await click('Clear passport details')
  await userEvent.click(await screen.findByRole('radio',{name:/Delete only/}))
  if (event==='background') {
    const visibility = vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden')
    fireEvent(document,new Event('visibilitychange'))
    expect(screen.queryByRole('dialog')).toBeNull()
    visibility.mockReturnValue('visible')
    fireEvent(document,new Event('visibilitychange'))
  } else if (event==='expired') {
    changeStatus(undefined)
    await click('Delete photo')
  } else if (event==='escape') await userEvent.keyboard('{Escape}')
  else await userEvent.click(within(screen.getByRole('dialog')).getAllByRole('button',{name:'Cancel'}).at(-1)!)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  if (event==='escape' || event==='cancel') {
    await waitFor(() => expect(screen.getByRole('button',{name:'Clear passport details'})).toHaveFocus())
  }
  expect(actions()).toEqual(['status'])
  expect(patch).not.toHaveBeenCalled()
})

it.each([412,503])('requires a fresh status after a photo delete fails with %i', async code => {
  const {actions, patch, perform, changeStatus} = await savedPhotoPage('')
  perform.mockImplementationOnce(async () => {
    changeStatus(undefined)
    throw new MemberDetailsError('unavailable',code)
  })
  await click('Clear passport details')
  await click('Delete photo')
  expect(await screen.findByRole('button',{name:'Check photo status'})).toBeEnabled()
  expect(screen.queryByRole('button',{name:'Clear passport details'})).toBeNull()
  changeStatus({version:'reloaded',expiresAt:253402300799})
  await click('Check photo status')
  expect(await screen.findByRole('button',{name:'Clear passport details'})).toBeEnabled()
  expect(actions()).toEqual(['status','delete','status'])
  expect(patch).not.toHaveBeenCalled()
})

it('returns focus to the card after deleting the last stored target', async () => {
  const {actions} = await savedPhotoPage('')
  await click('Clear passport details')
  await click('Delete photo')
  await waitFor(() => expect(document.getElementById('passport')).toHaveFocus())
  expect(actions()).toEqual(['status','delete'])
})

it('never replays a photo delete interrupted while in flight', async () => {
  const {actions, perform, changeStatus} = await savedPhotoPage('')
  perform.mockImplementationOnce((_action, _code, signal) => new Promise((_, reject) => {
    changeStatus(undefined)
    signal.addEventListener('abort',() => reject(signal.reason))
  }))
  await click('Clear passport details')
  await click('Delete photo')
  expect(screen.getByRole('button',{name:'Clear passport details'})).toBeDisabled()
  const visibility = vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden')
  fireEvent(document,new Event('visibilitychange'))
  visibility.mockReturnValue('visible')
  fireEvent(document,new Event('visibilitychange'))
  expect(await screen.findByRole('button',{name:'Check photo status'})).toBeEnabled()
  expect(actions()).toEqual(['status','delete'])
})

it('reads back a confirmed clear without resubmitting or dropping a conflicting draft', async () => {
  const {read, patch} = await page({photo:false,path:'/profile/member-details#passport'})
  await set('Passport number','Unsaved')
  read.mockRejectedValueOnce(new MemberDetailsError('unavailable',503))
  await click('Clear passport details')
  await click('Clear fields')
  expect(await screen.findByRole('button',{name:'Reload'})).toBeVisible()
  expect(document.querySelector('.hhc-toast')).toBeNull()
  read.mockResolvedValueOnce({etag:'newer',values:{passportNumber:'changed'}})
  await click('Reload')
  await click('Keep my draft')
  expect(screen.getByLabelText('Passport number')).toHaveValue('Unsaved')
  expect(patch).toHaveBeenCalledOnce()
})

it('does not apply an OCR result arriving in the dialog after deleting the photo', async () => {
  const {actions, patch} = await savedPhotoPage('')
  vi.spyOn(await import('../lib/prepare-passport-photo'),'preparePassportPhoto').mockImplementation(async file => file)
  let finish!: () => void
  vi.spyOn(await import('../lib/passport-scan'),'scanPassport').mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({number:'DELAYED',family:'SYNTHETIC',given:'NAME',expiry:'2030-01-01'})
  }))
  await userEvent.upload(await screen.findByLabelText('Choose photo'),new File(['fixture'],'test.jpg',{type:'image/jpeg'}))
  await waitFor(() => expect(finish).toBeDefined())
  await click('Clear passport details')
  await act(async () => finish())
  await click('Delete photo')
  expect(await screen.findByText('No current photo.')).toBeVisible()
  expect(screen.getByLabelText('Passport number')).toHaveValue('')
  expect(screen.getByLabelText('Passport surname')).toHaveValue('')
  expect(actions()).toEqual(['status','upload','delete'])
  expect(patch).not.toHaveBeenCalled()
})

it('requires a visible preview before offering to delete a photo after an uncertain replacement', async () => {
  const {actions, perform, changeStatus} = await savedPhotoPage('')
  vi.spyOn(await import('../lib/prepare-passport-photo'),'preparePassportPhoto').mockImplementation(async file => file)
  vi.spyOn(await import('../lib/passport-scan'),'scanPassport').mockResolvedValue(undefined)
  const revoke = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:synthetic'
    static revokeObjectURL = revoke
  })
  perform.mockImplementationOnce(async () => {
    changeStatus(undefined)
    throw new Error()
  })
  await userEvent.upload(await screen.findByLabelText('Choose photo'),new File(['fixture'],'test.jpg',{type:'image/jpeg'}))
  await screen.findByRole('button',{name:'Check photo status'})
  changeStatus({version:'photo-before',expiresAt:253402300799})
  await click('Check photo status')
  expect(await screen.findByText(/Preview it to check/)).toBeVisible()
  expect(screen.queryByRole('button',{name:'Clear passport details'})).toBeNull()
  perform.mockResolvedValueOnce({preview:new Blob(['fixture']),lifetimeMs:30_000})
  await click('Preview')
  fireEvent.load(await screen.findByRole('img',{name:'Passport data page photo'}))
  await click('Close preview')
  expect(revoke).toHaveBeenCalledWith('blob:synthetic')
  await click('Clear passport details')
  await click('Delete photo')
  expect(actions()).toEqual(['status','upload','status','preview','delete'])
})


it('recovers focus when the only saved photo expires during confirmation', async () => {
  let expired = false
  const {actions,patch} = await savedPhotoPage('', () => expired ? 0 : 100)
  await click('Clear passport details')
  await screen.findByRole('dialog')
  expired = true
  await waitFor(() => expect(document.getElementById('passport')).toHaveFocus())
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(actions()).toEqual(['status'])
  expect(patch).not.toHaveBeenCalled()
})

it('checks the receipt of an interrupted field clear without sending another patch', async () => {
  const {patch,read} = await page({photo:false,path:'/profile/member-details#passport'})
  const pending = new WeakSet<MemberSectionClient>()
  vi.spyOn(MemberSectionClient.prototype,'hasPendingWrite','get').mockImplementation(function(this:MemberSectionClient) {return pending.has(this)})
  patch.mockImplementationOnce(async function(this:MemberSectionClient) {
    pending.add(this)
    throw new MemberDetailsError('unavailable',503,true)
  })
  const check = vi.spyOn(MemberSectionClient.prototype,'reconcile').mockImplementationOnce(async function(this:MemberSectionClient) {
    pending.delete(this)
    return receipt
  })
  await set('Passport number','Unsaved')
  await click('Clear passport details')
  await click('Clear fields')
  read.mockResolvedValueOnce({etag:'newer',values:{passportNumber:'changed'}})
  await click('Check the last save')
  await click('Keep my draft')
  expect(screen.getByLabelText('Passport number')).toHaveValue('Unsaved')
  expect(patch).toHaveBeenCalledOnce()
  expect(check).toHaveBeenCalledOnce()
})

it('never moves a passport draft after focus changes during rotation', async () => {
  const viewport = Object.assign(new EventTarget(), { width: 402, height: 377, scale: 1 })
  vi.stubGlobal('visualViewport', viewport)
  await page()
  await set('Passport number','Draft')
  const field = screen.getByLabelText('Passport number')
  field.scrollIntoView = vi.fn()
  field.focus()
  vi.useFakeTimers()
  viewport.width = 874
  viewport.height = 80
  viewport.dispatchEvent(new Event('resize'))
  const next = screen.getByLabelText('Family name')
  next.focus()
  act(() => { vi.advanceTimersByTime(600) })
  expect(next).toHaveFocus()
  expect(field.scrollIntoView).not.toHaveBeenCalled()
  expect(field).toHaveValue('Draft')
})

it('requires explicit region for a local emergency landline independently of owner mobile', async () => {
  const {patch} = await page({mobile:'+819012345678'})
  await set('Phone','02 2345 6789')
  await save()
  expect(patch).not.toHaveBeenCalled()
  await userEvent.click(screen.getAllByRole('button',{name:/Country code/})[1])
  await userEvent.click(await screen.findByRole('option',{name:'Taiwan +886'}))
  await save()
  expect(patch).toHaveBeenCalledWith({emergencyMobile:'+886223456789'},'v2',expect.any(AbortSignal),null)
})

it('keeps scanned countries in the draft until saving, omitting unread fields', async () => {
  const {scan,upload,patch} = await passportScanner('')
  scan.mockResolvedValueOnce({number:'FIRST',family:'FIRST',given:'NAME',expiry:'2030-01-01',nationality:'MY'})
  await upload('first.jpg')
  await click('Use suggested values')
  expect(screen.getByRole('button',{name:/Nationality/})).toHaveTextContent('Malaysia')
  expect(screen.getByRole('button',{name:/Issuing country/})).toHaveTextContent('Select a country')
  expect(patch).not.toHaveBeenCalled()
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportName:'FIRST NAME',passportFamilyName:'FIRST',passportGivenName:'NAME',passportNumber:'FIRST',
    passportExpiry:'2030-01-01',nationality:'MY'},null,expect.any(AbortSignal),null)
})

it('lets the member finish a single name manually after failed OCR and never replaces it with a retry', async () => {
  const {scan,upload,patch} = await passportScanner('')
  scan.mockRejectedValueOnce(new Error('unreadable'))
    .mockResolvedValueOnce({number:'SYNTH',family:'OTHER',given:'PERSON',expiry:'2030-01-01'})
  await upload('unreadable.jpg')
  await screen.findByText(/enter details manually/)
  await set('Passport given names','SOLO')
  await userEvent.click(screen.getByRole('checkbox',{name:'I checked the passport and confirm the surname is left blank'}))
  await upload('retry.jpg')
  await click('Use suggested values')
  expect(screen.getByLabelText('Passport surname')).toHaveValue('')
  expect(screen.getByLabelText('Passport given names')).toHaveValue('SOLO')
  expect(screen.getByRole('checkbox',{name:'I checked the passport and confirm the surname is left blank'})).toBeChecked()
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportName:'SOLO',passportFamilyName:null,passportGivenName:null,
    passportNumber:'SYNTH', passportExpiry:'2030-01-01'},null,expect.any(AbortSignal),null)
})

it('never overwrites a saved printed passport name with normalized MRZ text', async () => {
  const {scan,upload,patch} = await passportScanner('TW',{passportName:'LEE, YI-EN'})
  scan.mockResolvedValueOnce({number:'SYNTH',family:'LEE',given:'YI EN',expiry:'2030-01-01'})
  await upload('retry.jpg')
  await click('Use suggested values')
  expect(screen.queryByText('LEE, YI-EN')).toBeNull()
  expect(screen.getByText(/The saved passport name has no separate fields/)).toBeVisible()
  expect(screen.getByLabelText('Passport surname')).toHaveValue('')
  expect(screen.getByLabelText('Passport given names')).toHaveValue('')
  await click('Save passport details')
  expect(patch).toHaveBeenCalledWith({passportExpiry:'2030-01-01'},'v3',expect.any(AbortSignal),null)
})

it('focuses one section tab at a time and marks unsaved tabs without losing drafts', async () => {
  await page({links:true})
  const personalTab = screen.getByRole('link', { name: 'Personal details' })
  const passportTab = screen.getByRole('link', { name: 'Passport and documents' })
  expect(personalTab).toHaveAttribute('data-active', 'true')
  expect(document.getElementById('personal')).toBeVisible()
  expect(document.getElementById('passport')).not.toBeVisible()
  await set('Given name', 'Draft')
  expect(personalTab.querySelector('.member-tab-dot')).not.toBeNull()
  await openTab('Passport and documents')
  expect(passportTab).toHaveAttribute('data-active', 'true')
  expect(document.getElementById('passport')).toBeVisible()
  expect(document.getElementById('personal')).not.toBeVisible()
  expect(personalTab.querySelector('.member-tab-dot')).not.toBeNull()
  await openTab('Personal details')
  expect(screen.getByLabelText('Given name')).toHaveValue('Draft')
})
