import { MemberDraft } from '../auth/member-draft'
import { ToastProvider } from '@hallelujahhomechurch/ui'
import {webcrypto} from 'node:crypto'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider, type AuthApi } from '../auth/auth-context'
import { LocaleProvider, useLocale } from '../i18n/locale-context'
import { MemberDetailsError, isMemberDetails } from '../lib/member-details'
import { MemberDetailsPage } from './MemberDetailsPage'

const transport = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn(), remove: vi.fn() }))
vi.mock('../lib/member-details', async original => ({ ...await original<typeof import('../lib/member-details')>(), MemberDetailsClient: class { binding = 'same'; load = transport.load; save = transport.save; remove = transport.remove } }))
const etag = '"b021b2c8-40b5-4f6a-8051-c30f6d0e9d22"'
const initial = { familyName: 'SyntheticPrivate', givenName: null, gender: null, identityDocument: null, mobile: null }
function MemberRoutes({draft}: {draft?: MemberDraft}) { return <Routes><Route path="/profile/member-details" element={<MemberDetailsPage draft={draft} />} /><Route path="/profile" element={<h1>General profile</h1>} /></Routes> }
function LocaleControl() { const { setLocale } = useLocale(); return <button onClick={() => setLocale('zh-Hant')}>Change locale</button> }
function page(registrationEvent?: string, draft?: MemberDraft) {
 const access = vi.fn().mockResolvedValue({ memberDetailsEligible: true })
 const api: AuthApi = { login: async () => ({ access_token: 'token' }), refreshAccessToken: async () => 'token', me: async () => ({ id: 'owner', email: 'owner@example.test' }), logout: async () => ({}), memberTransportFetch: vi.fn() }
 const router = createMemoryRouter([{ path: '*', element: <LocaleProvider><LocaleControl /><AuthProvider api={api} operationsApi={{ getMyAccess: access } as never}><ToastProvider dismissLabel="Dismiss"><MemberRoutes draft={draft} /></ToastProvider></AuthProvider></LocaleProvider> }], { initialEntries: [{pathname:'/profile/member-details', state:{registrationEvent}}] })
 const view = render(<RouterProvider router={router} />)
 return { ...view, access }
}
afterEach(()=>vi.unstubAllGlobals())
beforeEach(() => {
 vi.stubGlobal("crypto",webcrypto)
 document.cookie = 'hhc_locale=en'; document.documentElement.lang = 'en'; vi.spyOn(window, 'confirm').mockReturnValue(true); vi.clearAllMocks(); transport.load.mockResolvedValue({ details: initial, etag }); transport.save.mockResolvedValue(etag); transport.remove.mockResolvedValue(undefined)
})
describe('private member form', () => {
 it('uses concise controls and submits Taiwan local input as E.164', async () => {
  page(); await screen.findByLabelText('Family name')
  expect(screen.queryByText('These private details do not appear on your general profile.')).not.toBeInTheDocument()
  expect(screen.queryByText('All fields are optional.')).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Back' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Country code/ })).toBeInTheDocument()
  await userEvent.type(screen.getByLabelText('Mobile number'), '0934058627')
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(transport.save).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button',{name:/Country code/}))
  await userEvent.click(await screen.findByRole('option',{name:'Taiwan +886'}))
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(transport.save).toHaveBeenCalledWith({ ...initial, mobile: '+886934058627' }, etag, expect.any(AbortSignal)))
 })
 it('splits an existing international number and preserves it when editing another field', async () => {
  transport.load.mockResolvedValue({ details: { ...initial, mobile: '+819012345678' }, etag })
  page(); const field = await screen.findByLabelText('Family name')
  expect(screen.getByLabelText('Mobile number')).toHaveValue('9012345678')
  await userEvent.type(field, 'Changed')
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(transport.save).toHaveBeenCalledWith({ ...initial, familyName: 'SyntheticPrivateChanged', mobile: '+819012345678' }, etag, expect.any(AbortSignal)))
 })
 it('shows optional ordinary fields without lock controls and submits a replacement', async () => {
  page()
  const field = await screen.findByLabelText('Family name')
  expect(field).toHaveValue('SyntheticPrivate')
  expect(screen.getByRole('button', {name:/Gender/})).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /unlock|lock/i })).not.toBeInTheDocument()
  await userEvent.clear(field); await userEvent.type(field, 'UpdatedPrivate')
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(transport.save).toHaveBeenCalledWith({ ...initial, familyName: 'UpdatedPrivate' }, etag, expect.any(AbortSignal)))
 })
 it('preserves an unsaved draft when key bootstrap fails before submission', async () => {
  transport.save.mockRejectedValue(new MemberDetailsError('unavailable', 503, false))
  page(); const field = await screen.findByLabelText('Family name')
  await userEvent.clear(field); await userEvent.type(field, 'UnsavedPrivate'); await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect((await screen.findByText('Save failed')).closest('[role=alert]')).toHaveClass('hhc-toast--danger'); expect(field).toHaveValue('UnsavedPrivate'); expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
 })
 it('retains a draft but blocks writes until GET reconciles an uncertain result', async () => {
  transport.save.mockRejectedValue(new MemberDetailsError('unavailable', 503, true))
  page(); const field = await screen.findByLabelText('Family name')
  await userEvent.type(field, 'Draft'); await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await screen.findByRole('button', { name: 'Reload' }); expect(field).toHaveValue('SyntheticPrivateDraft'); expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
  await waitFor(() => expect(transport.load).toHaveBeenCalledTimes(2))
 })
  it('aborts in-flight private requests when leaving the page', async () => {
  const view = page(); await screen.findByLabelText('Family name')
  const signal = transport.load.mock.calls[0][0] as AbortSignal
  view.unmount(); expect(signal.aborted).toBe(true); expect(screen.queryByDisplayValue('SyntheticPrivate')).not.toBeInTheDocument()
 })
})

it('keeps the draft available after a CSRF rejection', async () => {
 transport.save.mockRejectedValue(new MemberDetailsError('ACC_CSRF_TOKEN_INVALID', 403))
 page(); const field = await screen.findByLabelText('Family name'); await userEvent.type(field, 'Draft')
 await userEvent.click(screen.getByRole('button', { name: 'Save changes' })); await screen.findByText('Save failed')
 expect(field).toHaveValue('SyntheticPrivateDraft'); expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
})
it('keeps the same editor across locale changes', async () => {
 page(); const field = await screen.findByLabelText('Family name'); await userEvent.type(field, 'Draft')
 await userEvent.click(screen.getByRole('button', { name: 'Change locale' }))
 expect(await screen.findByLabelText('姓')).toHaveValue('SyntheticPrivateDraft'); expect(transport.load).toHaveBeenCalledOnce()
})

it('blocks navigation and browser close with an unsaved draft, then allows confirmed discard', async () => {
 page(); const field = await screen.findByLabelText('Family name'); await userEvent.type(field, 'Draft')
 vi.mocked(window.confirm).mockReturnValue(false)
 await userEvent.click(screen.getByRole('link', { name: 'Back' }))
 expect(field).toHaveValue('SyntheticPrivateDraft'); expect(window.confirm).toHaveBeenCalledWith('Discard your unsaved changes?')
 const closing = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(closing); expect(closing.defaultPrevented).toBe(true)
 vi.mocked(window.confirm).mockReturnValue(true)
 await userEvent.click(screen.getByRole('link', { name: 'Back' }))
 await screen.findByRole('heading', { name: 'General profile' })
})

it('blocks navigation without offering to discard an in-flight save', async () => {
 let finish!: (value:string) => void
 transport.save.mockImplementationOnce(() => new Promise<string>(resolve => {finish = resolve}))
 page()
 await userEvent.type(await screen.findByLabelText('Family name'), 'Draft')
 await userEvent.click(screen.getByRole('button', { name:'Save changes' }))
 await waitFor(() => expect(transport.save).toHaveBeenCalledOnce())
 await userEvent.click(screen.getByRole('link', { name: 'Back' }))
 expect(window.confirm).not.toHaveBeenCalled()
 expect(screen.getByLabelText('Family name')).toHaveValue('SyntheticPrivateDraft')
 finish(etag)
 expect(await screen.findByText('Saved')).toBeVisible()
 await userEvent.click(screen.getByRole('link', { name: 'Back' }))
 expect(await screen.findByRole('heading', { name:'General profile' })).toBeVisible()
})

it('guards unsaved changes made only to the calling code', async () => {
 page(); await screen.findByLabelText('Family name')
 await userEvent.click(screen.getByRole('button', { name: /Country code/ }))
 await userEvent.click(await screen.findByRole('option', { name: 'Japan +81' }))
 vi.mocked(window.confirm).mockReturnValue(false)
 await userEvent.click(screen.getByRole('link', { name: 'Back' }))
 expect(window.confirm).toHaveBeenCalledWith('Discard your unsaved changes?')
 expect(screen.getByLabelText('Family name')).toBeInTheDocument()
})
it('recognizes a pasted international number and updates its country', async () => {
 page(); await screen.findByLabelText('Family name')
 await userEvent.type(screen.getByLabelText('Mobile number'), '+81 90 1234 5678')
 await userEvent.tab()
 expect(screen.getByRole('button', { name: /Country code/ })).toHaveTextContent('Japan +81')
 expect(screen.getByLabelText('Mobile number')).toHaveValue('+81 90 1234 5678')
 await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
 await waitFor(() => expect(transport.save).toHaveBeenCalledWith({ ...initial, mobile: '+819012345678' }, etag, expect.any(AbortSignal)))
})
it('rejects unsupported phone extensions and clears all details on confirmation', async () => {
 page(); await screen.findByLabelText('Family name')
 await userEvent.type(screen.getByLabelText('Mobile number'), '0934058627 ext.123')
 await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
 await screen.findByRole('alert'); expect(transport.save).not.toHaveBeenCalled()
 transport.load.mockResolvedValue({ details: null, etag: null })
 await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
 await waitFor(() => expect(transport.remove).toHaveBeenCalledWith(etag, expect.any(AbortSignal)))
 expect(await screen.findByLabelText('Mobile number')).toHaveValue('')
})

it('searches country names and calling codes before selecting a phone country', async () => {
 page(); await screen.findByLabelText('Family name')
 await userEvent.click(screen.getByRole('button', { name: /Country code/ }))
 const search = await screen.findByRole('searchbox', { name: 'Country code' })
 await userEvent.type(search, 'Japan')
 expect(screen.getByRole('option', { name: 'Japan +81' })).toBeInTheDocument()
 expect(screen.queryByRole('option', { name: 'Taiwan +886' })).not.toBeInTheDocument()
 await userEvent.clear(search); await userEvent.type(search, '886')
 expect(screen.getByRole('option', { name: 'Taiwan +886' })).toBeInTheDocument()
 await userEvent.clear(search); await userEvent.type(search, 'no-country-match')
 expect(await screen.findByRole('status')).toHaveTextContent('No matching countries.')
 await userEvent.clear(search); await userEvent.type(search, 'Japan')
 await userEvent.click(screen.getByRole('option', { name: 'Japan +81' }))
 await userEvent.type(screen.getByLabelText('Mobile number'), '09012345678')
 await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
 await waitFor(() => expect(transport.save).toHaveBeenCalledWith({ ...initial, mobile: '+819012345678' }, etag, expect.any(AbortSignal)))
})
it('does not mark member data dirty when only searching and dismissing countries', async () => {
 page(); await screen.findByLabelText('Family name')
 await userEvent.click(screen.getByRole('button', { name: /Country code/ }))
 await userEvent.type(await screen.findByRole('searchbox', { name: 'Country code' }), 'Japan')
 await userEvent.keyboard('{Escape}')
 await userEvent.click(screen.getByRole('link', { name: 'Back' }))
 await screen.findByRole('heading', { name: 'General profile' })
 expect(window.confirm).not.toHaveBeenCalled()
})

it('dismisses the save toast on navigation and never reports clearing as a save', async () => {
 page()
 await screen.findByLabelText('Family name')
 await userEvent.click(screen.getByRole('button', { name:'Save changes' }))
 expect(await screen.findByText('Saved')).toBeVisible()
 await userEvent.click(screen.getByRole('button', { name:'Clear' }))
 await waitFor(() => expect(transport.remove).toHaveBeenCalledOnce())
 expect(document.querySelector('.hhc-toast')).toBeNull()
 await userEvent.type(screen.getByLabelText('Family name'), 'New')
 await userEvent.click(screen.getByRole('button', { name:'Save changes' }))
 expect(await screen.findByText('Saved')).toBeVisible()
 await userEvent.click(screen.getByRole('link', { name:'Back' }))
 await screen.findByRole('heading', { name:'General profile' })
 expect(document.querySelector('.hhc-toast')).toBeNull()
})

it('normalizes full-width Taiwan ID and clears stale success on edit', async () => {
 page()
 const field = await screen.findByLabelText('Taiwan ID number (optional)')
 await userEvent.type(field, 'ａ１２３４５６７８９')
 await userEvent.click(screen.getByRole('button', { name:'Save changes' }))
 expect(transport.save).toHaveBeenCalledWith({...initial,identityDocument:'A123456789'}, etag, expect.any(AbortSignal))
 expect(await screen.findByText('Saved')).toHaveClass('hhc-toast__message')
 await userEvent.type(field, '1')
 expect(screen.queryByText('Saved')).toBeNull()
 await userEvent.click(screen.getByRole('button', { name:'Save changes' }))
 expect(field).toHaveFocus()
 expect(field).toHaveAttribute('aria-invalid','true')
})

it('write response lost keeps the draft for a conflicting edit after readback', async () => {
 transport.save.mockRejectedValueOnce(new MemberDetailsError('unavailable',503,true))
 page()
 await userEvent.type(await screen.findByLabelText('Family name'),'Draft')
 await userEvent.click(screen.getByRole('button', { name:'Save changes' }))
 transport.load.mockResolvedValue({details:{...initial, givenName:'Other'},etag:'next'})
 await userEvent.click(await screen.findByRole('button',{name:'Reload'}))
 await screen.findByRole('button',{name:'Keep my draft'})
 expect(screen.getByLabelText('Family name')).toHaveValue('SyntheticPrivateDraft')
 expect(transport.save).toHaveBeenCalledTimes(1)
})

it('clear response lost checks server and never repeats DELETE',async()=>{
 transport.remove.mockRejectedValueOnce(new MemberDetailsError('unavailable',0,true))
 page()
 await screen.findByLabelText('Family name')
 await userEvent.click(screen.getByRole('button',{name:'Clear'}))
 transport.load.mockResolvedValue({details:null,etag:null})
 await userEvent.click(await screen.findByRole('button',{name:'Reload'}))
 await screen.findByText('There are no saved details to clear.')
 expect(transport.remove).toHaveBeenCalledTimes(1)
 expect(screen.getByRole('button',{name:'Clear'})).toBeDisabled()
})

it('compares edited mobile after 412 and preserves latest changes to unedited fields',async()=>{
 transport.save.mockRejectedValueOnce(new MemberDetailsError('conflict',412))
 page()
 await userEvent.type(await screen.findByLabelText('Mobile number'),'+886934058627')
 await userEvent.click(screen.getByRole('button',{name:'Save changes'}))
 transport.load.mockResolvedValue({details:{...initial,givenName:'Latest',identityDocument:'A123456789'},etag:'next'})
 await userEvent.click(await screen.findByRole('button',{name:'Reload'}))
 await screen.findByRole('button',{name:'Keep my draft'})
 expect(screen.getByRole('list')).toHaveTextContent('Mobile number')
 await userEvent.click(screen.getByRole('button',{name:'Keep my draft'}))
 expect(screen.getByLabelText('Given name')).toHaveValue('Latest')
 expect(transport.save).toHaveBeenCalledTimes(1)
 await userEvent.click(screen.getByRole('button',{name:'Save changes'}))
 expect(transport.save).toHaveBeenLastCalledWith({...initial,givenName:'Latest',identityDocument:'A123456789',mobile:'+886934058627'},'next',expect.any(AbortSignal))
})

it('keeps a pending save locked while readback still shows the original ETag',async()=>{
 transport.save.mockRejectedValueOnce(new MemberDetailsError('timeout',0,true))
 page()
 await userEvent.type(await screen.findByLabelText('Family name'),'Draft')
 await userEvent.click(screen.getByRole('button',{name:'Save changes'}))
 await userEvent.click(await screen.findByRole('button',{name:'Reload'}))
 await screen.findByText(/request may still be processing/)
 expect(screen.getByRole('button',{name:'Save changes'})).toBeDisabled()
 expect(transport.save).toHaveBeenCalledTimes(1)
})

describe('shared gender selector', () => {
 it('offers exactly the three Traditional Chinese choices in order and sends the selected key', async () => {
  page()
  await screen.findByLabelText('Family name')
  await userEvent.click(screen.getByText('Change locale'))
  const trigger = await screen.findByRole('button', {name:/性別/})
  expect(trigger).toHaveTextContent('未提供')
  await userEvent.click(trigger)
  const options = await screen.findAllByRole('option')
  expect(options.map(row => row.getAttribute('aria-label') ?? row.textContent?.replace('✓',''))).toEqual(['未提供','男','女'])
  await userEvent.click(options[2])
  await userEvent.click(screen.getByRole('button', {name:'儲存變更'}))
  await waitFor(() => expect(transport.save).toHaveBeenCalledWith({...initial,gender:'female'},etag,expect.any(AbortSignal)))
 })
 it.each(['other','prefer_not_to_say'])('does not overwrite the old %s code when editing another field', async gender => {
  transport.load.mockResolvedValue({details:{...initial,gender},etag})
  page()
  expect(await screen.findByRole('button',{name:/Gender/})).toHaveTextContent('—')
  await userEvent.type(screen.getByLabelText('Given name'),'X')
  await userEvent.click(screen.getByRole('button',{name:'Save changes'}))
  await waitFor(() => expect(transport.save).toHaveBeenCalledWith({...initial,gender,givenName:'X'},etag,expect.any(AbortSignal)))
 })
})

it('ignores retired event return state', async () => {
 page(crypto.randomUUID())
 await screen.findByLabelText('Family name')
 expect(document.querySelector('a[href^="/registrations"]')).toBeNull()
})

it('does not submit a short phone, retains the draft, and allows clearing the gender', async () => {
 transport.load.mockResolvedValue({ details: { ...initial, gender: 'female' }, etag })
 page()
 await userEvent.type(await screen.findByLabelText('Given name'), 'Draft')
 await userEvent.click(screen.getByRole('button', { name: /Gender/ }))
 await userEvent.click(await screen.findByRole('option', {name:'Not provided'}))
 const phone = screen.getByLabelText('Mobile number')
 await userEvent.type(phone, '0912')
 await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
 expect(transport.save).not.toHaveBeenCalled()
 expect(screen.getByRole('alert')).toHaveTextContent('country code')
 expect(phone).toHaveFocus()
 await userEvent.clear(phone)
 await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
 expect(transport.save).toHaveBeenCalledWith({...initial, givenName:'Draft'}, etag, expect.any(AbortSignal))
})

it('does not block a name correction on a legacy unrecognized country prefix', async () => {
 transport.load.mockResolvedValue({ details: { ...initial, mobile: '+999123456789' }, etag })
 page()
 await userEvent.type(await screen.findByLabelText('Given name'), 'Draft')
 await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
 expect(transport.save).toHaveBeenCalledWith({...initial, mobile:'+999123456789', givenName:'Draft'},etag,expect.any(AbortSignal))
})

it('explains the optional Taiwan ID and clears a rejected document without sending it', async () => {
 transport.load.mockResolvedValue({ details: { ...initial, identityDocument: 'A123456789' }, etag })
 page()
 const id = await screen.findByLabelText('Taiwan ID number (optional)')
 expect(id).toHaveAccessibleDescription(/Leave blank.*passport/)
 await userEvent.clear(id)
 await userEvent.type(id, 'AB123')
 const save = screen.getByRole('button',{name:'Save changes'})
 await userEvent.click(save)
 expect(transport.save).not.toHaveBeenCalled()
 await userEvent.clear(id)
 await userEvent.click(save)
 expect(transport.save).toHaveBeenCalledWith(initial, etag, expect.any(AbortSignal))
})

it('reads both name shapes and rejects ambiguous or malformed names', () => {
 const single = { ...initial, familyName:null, singleName:'海 空' }
 expect(isMemberDetails(initial)).toBe(true)
 expect(isMemberDetails(single)).toBe(true)
 for (const extra of [{givenName:'X'}, {familyName:'Y'}, {singleName:' '}, {singleName:'山'.repeat(129)}, {extension:null}]) {
   expect(isMemberDetails({...single,...extra})).toBe(false)
 }
})

it('only saves an explicitly chosen single name and never splits on spaces', async () => {
 transport.load.mockResolvedValue({ details:initial, etag, singleNameEnabled:true })
 page()
 await userEvent.click(await screen.findByLabelText('I have a single name'))
 expect(screen.queryByLabelText('Family name')).toBeNull()
 const save = screen.getByRole('button',{name:'Save changes'})
 await userEvent.click(save)
 expect(transport.save).not.toHaveBeenCalled()
 await userEvent.type(screen.getByLabelText('Single name'), '海 空')
 await userEvent.click(save)
 expect(transport.save).toHaveBeenCalledWith({...initial,familyName:null,singleName:'海 空'}, etag, expect.any(AbortSignal))
})

it('preserves a stored single name while single name editing is off', async () => {
 const details = {...initial,familyName:null,singleName:'海 空'}
 transport.load.mockResolvedValue({ details, etag })
 page()
 expect(await screen.findByLabelText('Single name')).toBeDisabled()
 await userEvent.type(screen.getByLabelText('Mobile number'), '+819012345678')
 await userEvent.click(screen.getByRole('button',{name:'Save changes'}))
 expect(transport.save).toHaveBeenCalledWith({...details,mobile:'+819012345678'}, etag, expect.any(AbortSignal))
})

it('requires both parts before replacing an existing single name', async () => {
 const details = {...initial,familyName:null,singleName:'海 空'}
 transport.load.mockResolvedValue({ details, etag, singleNameEnabled:true })
 page()
 await userEvent.click(await screen.findByLabelText('I have a single name'))
 await userEvent.type(screen.getByLabelText('Family name'), '山')
 const save = screen.getByRole('button',{name:'Save changes'})
 await userEvent.click(save)
 expect(transport.save).not.toHaveBeenCalled()
 expect(screen.getByLabelText('Given name')).toHaveFocus()
 await userEvent.type(screen.getByLabelText('Given name'), '川')
 await userEvent.click(save)
 expect(transport.save).toHaveBeenCalledWith({...details,singleName:null,familyName:'山',givenName:'川'}, etag, expect.any(AbortSignal))
})

it('retains the latest single name when replaying only a phone correction after conflict', async () => {
 transport.save.mockRejectedValueOnce(new MemberDetailsError('conflict',412))
 page()
 await userEvent.type(await screen.findByLabelText('Mobile number'),'+819012345678')
 await userEvent.click(screen.getByRole('button',{name:'Save changes'}))
 const details = {...initial,familyName:null,singleName:'海 空'}
 transport.load.mockResolvedValue({details,etag:'next'})
 await userEvent.click(await screen.findByRole('button',{name:'Reload'}))
 await userEvent.click(await screen.findByRole('button',{name:'Keep my draft'}))
 expect(screen.getByLabelText('Single name')).toHaveValue('海 空')
 await userEvent.click(screen.getByRole('button',{name:'Save changes'}))
 expect(transport.save).toHaveBeenLastCalledWith({...details,mobile:'+819012345678'},'next',expect.any(AbortSignal))
})

it('keeps an untouched international trunk prefix when saving a gender edit', async () => {
 const details = {...initial, mobile:'+8860912345678'}
 transport.load.mockResolvedValue({details,etag})
 page()
 expect(await screen.findByLabelText('Mobile number')).toHaveValue(details.mobile)
 await userEvent.click(screen.getByRole('button',{name:/Gender/}))
 await userEvent.click((await screen.findAllByRole('option'))[2])
 await userEvent.click(screen.getByRole('button',{name:'Save changes'}))
 expect(transport.save).toHaveBeenCalledWith({...details,gender:'female'},etag,expect.any(AbortSignal))
})

it('retains the newer server mobile after conflict on a draft with a legacy trunk prefix', async () => {
 transport.load.mockResolvedValue({details:{...initial,mobile:'+8860912345678'},etag})
 transport.save.mockRejectedValueOnce(new MemberDetailsError('conflict',412))
 page()
 await userEvent.type(await screen.findByLabelText('Given name'),'Draft')
 await userEvent.click(screen.getByRole('button',{name:'Save changes'}))
 const details = {...initial,mobile:'+819012345678'}
 transport.load.mockResolvedValue({details,etag:'next'})
 await userEvent.click(await screen.findByRole('button',{name:'Reload'}))
 await userEvent.click(await screen.findByRole('button',{name:'Keep my draft'}))
 await userEvent.click(screen.getByRole('button',{name:'Save changes'}))
 expect(transport.save).toHaveBeenLastCalledWith({...details,givenName:'Draft'},'next',expect.any(AbortSignal))
})

it.each([true,false])('restores only the stored name when single editing is disabled during suspension (single=%s)', async wasSingle => {
 const single = {...initial, familyName:null, singleName:'海 空'}
 const original = wasSingle ? single : initial
 const fields = wasSingle ? {...initial, singleName:null} : single
 transport.load.mockResolvedValue({details:original,etag})
 const store = new MemberDraft()
 store.save({owner:'owner',session:'same',etag,original,fields,phone:{region:'JP',raw:'09012345678'}})
 store.suspend()
 page(undefined,store)
 await userEvent.click(await screen.findByRole('button',{name:'Restore saved name'}))
 expect(screen.getByLabelText('Mobile number')).toHaveValue('09012345678')
 expect(transport.save).not.toHaveBeenCalled()
 await userEvent.click(screen.getByRole('button',{name:'Save changes'}))
 expect(transport.save).toHaveBeenCalledWith({...original,mobile:'+819012345678'},etag,expect.any(AbortSignal))
})
