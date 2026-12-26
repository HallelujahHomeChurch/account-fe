import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { MemberDetailsError, MemberSectionClient, MemberSubjectClient, PassportPhotoClient } from '../lib/member-details'
import { ProfileSectionsPage } from './ProfileSectionsPage'

const self = { subjectId: crypto.randomUUID(), kind: 'self' as const }
const child = { subjectId: crypto.randomUUID(), kind: 'child' as const }
const send = vi.fn()
const expiry = Math.floor(Date.now() / 1000) + 1200
const sample = new File(['fixture'], 'never-render-this-name.jpg', { type: 'image/jpeg' })
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }))
const code = async (value: string) => fireEvent.change(await screen.findByLabelText('Authenticator code'), { target: { value } })
const enter = async (value: string, name: string | RegExp) => { await code(value); await click(name) }

function page(enabled = true) {
  vi.spyOn(MemberSubjectClient.prototype, 'subjects').mockResolvedValue([self, child])
  vi.spyOn(MemberSubjectClient.prototype, 'binding', 'get').mockReturnValue('a'.repeat(64))
  vi.spyOn(MemberSubjectClient.prototype, 'sameSession').mockResolvedValue(true)
  return render(<LocaleProvider><ProfileSectionsPage owner={self.subjectId} allowed photoEnabled={enabled} send={send} /></LocaleProvider>)
}

async function photos(person: RegExp = /^Myself$/) {
  const rendered = page()
  await enter('100001', 'Verify and choose person')
  await click(person)
  await click('Passport data page photo')
  return rendered
}

function simulatePhoto(present: boolean) {
  let status: PassportPhotoClient['status']
  vi.spyOn(PassportPhotoClient.prototype, 'status', 'get').mockImplementation(() => status)
  return vi.spyOn(PassportPhotoClient.prototype, 'perform').mockImplementation(async action => {
    if (action === 'upload') present = true
    if (action === 'delete') present = false
    status = { version: crypto.randomUUID(), expiresAt: present ? expiry : undefined }
    if (action === 'preview') return { preview: new Blob(['fixture'], {type:'image/jpeg'}), lifetimeMs: 30_000 }
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('keeps the pilot closed when the separate capability is absent', async () => {
  page(false)
  await enter('100001', 'Verify and choose person')
  await click('Myself')
  expect(screen.getByRole('button', { name: 'Travel documents' })).toBeVisible()
  expect(screen.queryByText('Passport data page photo')).toBeNull()
  expect(screen.queryByText('Dependent details')).toBeNull()
})

it('uses the shared gender options and patches only the changed dependent field', async () => {
  document.cookie = 'hhc_locale=zh-Hant; Path=/'
  vi.spyOn(MemberSectionClient.prototype, 'binding', 'get').mockReturnValue('a'.repeat(64))
  vi.spyOn(MemberSectionClient.prototype, 'read').mockResolvedValue({ etag: 'v1', values: { gender: 'other', givenName: 'Fixture' } })
  const patch = vi.spyOn(MemberSectionClient.prototype, 'patch').mockResolvedValue({ version: 'v2', operationId: 'op', expiresAt: expiry })
  page()
  fireEvent.change(await screen.findByLabelText('驗證器代碼'), { target: { value: '100001' } })
  await click('驗證並選擇對象')
  await click(/^孩子/)
  await click('家屬基本資料')
  fireEvent.change(await screen.findByLabelText('驗證器代碼'), { target: { value: '100002' } })
  await click('讀取所選資料')
  expect(screen.queryByRole('textbox', {name: '性別'})).toBeNull()
  await click(/性別/)
  const options = await screen.findAllByRole('option')
  expect(options.map(row => row.getAttribute('aria-label') ?? row.textContent?.replace('✓',''))).toEqual(['未提供','男','女'])
  await userEvent.click(options[0])
  expect(screen.getByRole('button',{name:/性別/})).toHaveTextContent('未提供')
  await click(/性別/)
  await userEvent.click((await screen.findAllByRole('option'))[2])
  fireEvent.change(await screen.findByLabelText('驗證器代碼'), { target: { value: '100003' } })
  await click('儲存變更')
  expect(patch).toHaveBeenCalledWith({ gender: 'female' }, 'v1', expect.any(AbortSignal), '100003')
})

it('requires status and a new code per action, confirms replacements and deletion, then clears on exit', async () => {
  const perform = simulatePhoto(false)
  await photos(/^Child/)
  expect(perform).not.toHaveBeenCalled()
  expect(screen.queryByLabelText('Choose photo')).toBeNull()
  await enter('100002', 'Check photo status')
  await screen.findByText('No current photo.')
  expect(document.querySelector('input[capture]')).toBeNull()
  expect(screen.getByText(/pre-approved mock/i)).toBeInTheDocument()
  await userEvent.upload(screen.getByLabelText('Choose photo'), sample)
  expect(document.body.innerHTML).not.toContain(sample.name)
  expect(screen.getByText('One photo selected')).toBeVisible()
  await click('Clear selection')
  expect(screen.queryByText('One photo selected')).toBeNull()
  expect(screen.queryByRole('button', {name:'Encrypt and upload'})).toBeNull()
  expect(perform).toHaveBeenCalledOnce()
  await userEvent.upload(screen.getByLabelText('Choose photo'), sample)
  expect(screen.getByRole('button', { name: 'Encrypt and upload' })).toBeDisabled()
  await enter('100003', 'Encrypt and upload')
  await screen.findByText(/Photo saved until/)
  await userEvent.upload(screen.getByLabelText('Choose photo'), sample)
  await enter('100004', 'Replace photo')
  expect(perform).toHaveBeenCalledTimes(2)
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent(/Child/)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Replace photo' }))
  await enter('100005', 'Delete photo')
  await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete photo' }))
  await screen.findByText('No current photo.')
  expect(perform.mock.calls.map(([action, otp]) => [action, otp])).toEqual([
    ['status', '100002'], ['upload', '100003'], ['upload', '100004'], ['delete', '100005'],
  ])
  await click('Back')
  expect(screen.queryByLabelText('Choose photo')).toBeNull()
  expect(screen.getByLabelText('Authenticator code')).toHaveValue('')
})

it.each(['close', 'hide', 'unmount', 'expire'])('revokes short-lived previews on %s', async reason => {
  const revoke = vi.fn()
  const create = vi.fn(() => 'blob:synthetic')
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke })
  simulatePhoto(true)
  const { unmount } = await photos()
  await enter('100002', 'Check photo status')
  await code('100003')
  const button = await screen.findByRole('button', { name: /Preview for/ })
  if (reason === 'expire') {
    vi.useFakeTimers()
    await act(async () => { fireEvent.click(button) })
    await act(async () => { await vi.advanceTimersByTimeAsync(30_001) })
  } else {
    await userEvent.click(button)
    expect(await screen.findByRole('img', {name: 'Passport data page photo'})).toHaveAttribute('src', 'blob:synthetic')
    if (reason === 'close') await click('Close preview')
    if (reason === 'unmount') unmount()
    if (reason === 'hide') {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
      fireEvent(document, new Event('visibilitychange'))
    }
  }
  expect(create).toHaveBeenCalledTimes(1)
  expect(revoke).toHaveBeenCalledWith('blob:synthetic')
  expect(screen.queryByRole('img', {name: 'Passport data page photo'})).toBeNull()
})

it('aborts pending operations before rendering a late preview after a switch', async () => {
  const perform = simulatePhoto(true)
  await photos()
  await enter('100002', 'Check photo status')
  let finish!: () => void
  perform.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ preview: new Blob(['fixture'], {type:'image/jpeg'}), lifetimeMs: 30_000 }) }))
  await enter('100003', /Preview for/)
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  fireEvent(document, new Event('visibilitychange'))
  expect(perform.mock.calls[1][2].aborted).toBe(true)
  hidden.mockReturnValue(false)
  fireEvent(document, new Event('visibilitychange'))
  await act(async () => finish())
  expect(await screen.findByLabelText('Authenticator code')).toHaveValue('')
  expect(screen.queryByRole('img', {name: 'Passport data page photo'})).toBeNull()
})

it('refuses unsupported files, invalidates a stale version and locks on lost eligibility', async () => {
  const perform = simulatePhoto(false)
  await photos()
  await enter('100002', 'Check photo status')
  await userEvent.upload(screen.getByLabelText('Choose photo'), new File([], 'empty.jpg', { type: 'image/jpeg' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/Photo rejected/)
  expect(perform).toHaveBeenCalledTimes(1)
  await userEvent.upload(screen.getByLabelText('Choose photo'), sample)
  vi.spyOn(PassportPhotoClient.prototype, 'status', 'get').mockReturnValue(undefined)
  perform.mockRejectedValueOnce(new MemberDetailsError('conflict', 412))
  await enter('100003', 'Encrypt and upload')
  expect(await screen.findByRole('alert')).toHaveTextContent(/status changed/)
  expect(screen.queryByLabelText('Choose photo')).toBeNull()
  perform.mockRejectedValueOnce(new MemberDetailsError('denied', 403))
  await enter('100004', 'Check photo status')
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/Could not verify/))
  expect(screen.queryByText('Passport data page photo')).toBeNull()
})

it.each([true,false])('edits an existing full name without changing its format (name edit=%s)', async changeName => {
  vi.spyOn(MemberSubjectClient.prototype,'supportsDependentFullName','get').mockReturnValue(true)
  vi.spyOn(MemberSubjectClient.prototype,'supportsSingleName','get').mockReturnValue(true)
  vi.spyOn(MemberSubjectClient.prototype,'singleNameEnabled','get').mockReturnValue(true)
  vi.spyOn(MemberSectionClient.prototype,'binding','get').mockReturnValue('a'.repeat(64))
  const read = vi.spyOn(MemberSectionClient.prototype,'read').mockResolvedValue({etag:'v1',values:{fullName:'王 Mary-Jane',mobile:'+819012345678'}})
  const patch = vi.spyOn(MemberSectionClient.prototype,'patch').mockResolvedValue({version:'v2',operationId:'op',expiresAt:expiry})
  page()
  await enter('100001','Verify and choose person')
  await click(/^Child/)
  await click('Dependent details')
  await enter('100002','Read selected details')
  const input = await screen.findByLabelText('Full name')
  expect(read.mock.calls[0][0]).toContain('fullName')
  expect(input).toHaveValue('王 Mary-Jane')
  expect(screen.queryByLabelText('I have a single name')).toBeNull()
  expect(screen.queryByLabelText('Family name')).toBeNull()
  expect(screen.queryByLabelText('Given name')).toBeNull()
  await code('100003')
  expect(screen.getByRole('button',{name:'Save changes'})).toBeDisabled()
  const longName = '𠀀'.repeat(198)+'\u200c\u200d'
  if (changeName) {
    for (const value of ['   ','王'.repeat(201),'\ufeff王','王\u0001','王\u202e明']) {
      fireEvent.change(input,{target:{value}})
      expect(input).toHaveValue(value)
      expect(screen.getByRole('alert')).toHaveTextContent('1 to 200')
      expect(screen.getByRole('button',{name:'Save changes'})).toBeDisabled()
    }
    fireEvent.change(input,{target:{value:' '+longName+' '}})
  } else {
    await userEvent.clear(screen.getByLabelText('Mobile number'))
  }
  await click('Save changes')
  expect(patch).toHaveBeenCalledWith(changeName?{fullName:longName}:{mobile:null},'v1',expect.any(AbortSignal),'100003')
})

it('switches dependent names in a single conditional patch', async () => {
  vi.spyOn(MemberSubjectClient.prototype,'supportsDependentFullName','get').mockReturnValue(true)
  vi.spyOn(MemberSubjectClient.prototype,'supportsSingleName','get').mockReturnValue(true)
  vi.spyOn(MemberSubjectClient.prototype,'singleNameEnabled','get').mockReturnValue(true)
  vi.spyOn(MemberSectionClient.prototype,'binding','get').mockReturnValue('a'.repeat(64))
  vi.spyOn(MemberSectionClient.prototype,'read').mockResolvedValue({etag:'v1',values:{familyName:'One',givenName:'Two'}})
  const patch = vi.spyOn(MemberSectionClient.prototype,'patch').mockResolvedValue({version:'v2',operationId:'op',expiresAt:expiry})
  page()
  await enter('100001','Verify and choose person')
  await click(/^Child/)
  await click('Dependent details')
  await enter('100002','Read selected details')
  expect(screen.queryByLabelText('Full name')).toBeNull()
  await userEvent.click(await screen.findByLabelText('I have a single name'))
  await userEvent.type(screen.getByLabelText('Single name'),'海 空')
  await enter('100003','Save changes')
  expect(patch).toHaveBeenCalledWith({familyName:null,givenName:null,singleName:'海 空'},'v1',expect.any(AbortSignal),'100003')
})

it.each([['Dependent details','Mobile number','mobile'],['Emergency contact','Phone (+country code)','emergencyMobile']])(
  'requires explicit region and patches the authorized %s number only', async (section,label,key) => {
  vi.spyOn(MemberSectionClient.prototype,'binding','get').mockReturnValue('a'.repeat(64))
  vi.spyOn(MemberSectionClient.prototype,'read').mockResolvedValue({etag:'v1',values:{}})
  const patch = vi.spyOn(MemberSectionClient.prototype,'patch').mockResolvedValue({version:'v2',operationId:'op',expiresAt:expiry})
  page()
  await enter('100001','Verify and choose person')
  await click(/^Child/)
  await click(section)
  await enter('100002','Read selected details')
  await userEvent.type(await screen.findByLabelText(label),'09012345678')
  await code('100003')
  expect(screen.getByRole('button',{name:'Save changes'})).toBeDisabled()
  await click(/Country code/)
  await userEvent.click(await screen.findByRole('option',{name:'Japan +81'}))
  await click('Save changes')
  expect(patch).toHaveBeenCalledWith({[key]:'+819012345678'},'v1',expect.any(AbortSignal),'100003')
  })

it('keeps a read-only single name and an unknown mobile untouched until explicit clearing', async () => {
  vi.spyOn(MemberSubjectClient.prototype,'supportsSingleName','get').mockReturnValue(true)
  vi.spyOn(MemberSectionClient.prototype,'binding','get').mockReturnValue('a'.repeat(64))
  const read = vi.spyOn(MemberSectionClient.prototype,'read').mockResolvedValue({etag:'v1',values:{singleName:'海 空',mobile:'+999123456789'}})
  const patch = vi.spyOn(MemberSectionClient.prototype,'patch').mockResolvedValue({version:'v2',operationId:'op',expiresAt:expiry})
  page()
  await enter('100001','Verify and choose person')
  await click(/^Child/)
  await click('Dependent details')
  await enter('100002','Read selected details')
  expect(await screen.findByLabelText('Single name')).toBeDisabled()
  expect(read.mock.calls[0][0]).not.toContain('fullName')
  const mobile = screen.getByLabelText('Mobile number')
  expect(mobile).toHaveValue('+999123456789')
  await code('100003')
  expect(screen.getByRole('button',{name:'Save changes'})).toBeDisabled()
  await userEvent.clear(mobile)
  await click('Save changes')
  expect(patch).toHaveBeenCalledWith({mobile:null},'v1',expect.any(AbortSignal),'100003')
  expect(screen.queryByLabelText('Mobile number')).toBeNull()
})

it('omits unedited countries when changing a dependent passport number', async () => {
  vi.spyOn(MemberSectionClient.prototype,'binding','get').mockReturnValue('a'.repeat(64))
  vi.spyOn(MemberSectionClient.prototype,'read').mockResolvedValue({etag:'v1',values:{nationality:'MY'}})
  const patch = vi.spyOn(MemberSectionClient.prototype,'patch').mockResolvedValue({version:'v2',operationId:'op',expiresAt:expiry})
  page()
  await enter('100001','Verify and choose person')
  await click(/^Child/)
  await click('Travel documents')
  await enter('100002','Read selected details')
  expect(await screen.findByLabelText('Nationality')).toHaveValue('MY')
  expect(screen.getByLabelText('Passport surname')).toHaveAttribute('readonly')
  expect(screen.getByLabelText('Passport given names')).toHaveAttribute('readonly')
  expect(screen.getByLabelText('Issuing country')).toHaveValue('')
  await userEvent.type(screen.getByLabelText('Passport number'),'FIXTURE')
  await enter('100003','Save changes')
  expect(patch).toHaveBeenCalledWith({passportNumber:'FIXTURE'},'v1',expect.any(AbortSignal),'100003')
})

it.each(['split','combined'])('saves both passport parts for a dependent with an existing %s name', async kind => {
  vi.spyOn(MemberSubjectClient.prototype,'supportsPassportName','get').mockReturnValue(true)
  vi.spyOn(MemberSectionClient.prototype,'binding','get').mockReturnValue('a'.repeat(64))
  const values: Record<string, string> = kind === 'split'
    ? {passportFamilyName:'VAN DER',passportGivenName:'LIN'}
    : {passportName:'VAN DER ANG-YI'}
  const read = vi.spyOn(MemberSectionClient.prototype,'read').mockResolvedValue({etag:'v1',values})
  const patch = vi.spyOn(MemberSectionClient.prototype,'patch').mockResolvedValue({version:'v2',operationId:'op',expiresAt:expiry})
  page()
  await enter('100001','Verify and choose person')
  await click(/^Child/)
  await click('Travel documents')
  await enter('100002','Read selected details')
  expect(read.mock.calls[0][0]).toContain('passportName')
  expect(read.mock.calls[0][0]).not.toContain('passportAlias')
  const surname = await screen.findByLabelText('Passport surname')
  const input=screen.getByLabelText('Passport given names')
  expect(surname).toHaveValue(values.passportFamilyName ?? '')
  expect(input).toHaveValue(values.passportGivenName ?? '')
  expect(screen.queryByText('VAN DER ANG-YI')).toBeNull()
  fireEvent.change(surname,{target:{value:'VAN DER'}})
  fireEvent.change(input,{target:{value:'ANG-YI'}})
  await enter('100003','Save changes')
  expect(patch).toHaveBeenCalledWith({passportName:'VAN DER ANG-YI',passportFamilyName:'VAN DER',passportGivenName:'ANG-YI'},
    'v1',expect.any(AbortSignal),'100003')
})
