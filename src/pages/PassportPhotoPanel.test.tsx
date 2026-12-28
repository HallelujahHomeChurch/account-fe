import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import type { PassportPhotoClient, PhotoAction } from '../lib/member-details'
import { PassportPhotoPanel } from './PassportPhotoPanel'

vi.mock('../lib/prepare-passport-photo', () => ({
  preparePassportPhoto: async () => new File(['normalized'], 'photo.jpg', {type:'image/jpeg'}),
}))

it.each(['new','replacement','interrupted'])('uploads a %s selection once despite unreadable text', async mode => {
  const saved = {version:'saved', expiresAt:253402300799}
  let status: PassportPhotoClient['status'] = mode==='replacement' ? saved : {version:'new'}
  const perform = vi.fn(async (action: PhotoAction) => {
    if (mode==='interrupted' && action==='upload') {
      status=undefined
      throw new Error('unknown')
    }
    status=saved
  })
  const scan = vi.fn().mockResolvedValue(undefined)
  const client = {scan, perform, get status(){return status}} as unknown as PassportPhotoClient
  render(<LocaleProvider><PassportPhotoPanel client={client} selfService person="Self" apply={vi.fn()} onLocked={vi.fn()} /></LocaleProvider>)
  expect(screen.getByText(/uploads it immediately/)).toBeVisible()
  await userEvent.upload(screen.getByLabelText('Choose photo'),new File(['source'],'private.jpg',{type:'image/jpeg'}))
  if (mode !== 'interrupted') expect(await screen.findByText(/Unable to read/)).toBeVisible()
  await waitFor(()=>expect(perform).toHaveBeenCalledOnce())
  expect(perform).toHaveBeenCalledWith('upload',null,expect.any(AbortSignal),expect.objectContaining({name:'photo.jpg'}))
  if (mode==='interrupted') {
    expect(scan).not.toHaveBeenCalled()
    expect(await screen.findByRole('alert')).toHaveTextContent(/Result unknown/)
    expect(screen.queryByText(/Unable to read/)).toBeNull()
    expect(screen.queryByText(/retention policy/)).toBeNull()
  } else {
    expect(scan).toHaveBeenCalledOnce()
    expect(scan).toHaveBeenCalledWith('saved',expect.any(AbortSignal))
    expect(screen.getByRole('button',{name:'Replace photo'})).toBeEnabled()
    expect(screen.getByText(/retention policy/)).toBeVisible()
    expect(screen.getByRole('button',{name:'Preview'})).toBeEnabled()
  }
})

it.each(['glare','timeout'])('keeps the uploaded photo and preview available after %s', async mode => {
  const scan = vi.fn<PassportPhotoClient['scan']>(async () => {
    if (mode === 'timeout') return new Promise<never>(() => {})
    return 'glare'
  })
  try {
    const perform = vi.fn(async () => undefined)
    const client = {scan, status:{version:'stored',expiresAt:253402300799},perform} as unknown as PassportPhotoClient
    const apply = vi.fn()
    render(<LocaleProvider><PassportPhotoPanel client={client} selfService person="Self" onLocked={vi.fn()} apply={apply} /></LocaleProvider>)
    vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Choose photo'), {target:{files:[new File(['source'],'test.jpg',{type:'image/jpeg'})]}})
    })
    expect(scan).toHaveBeenCalledOnce()
    expect(screen.getByRole('button',{name:'Preview'})).toBeEnabled()
    if (mode === 'timeout') {
      await act(async () => { await vi.advanceTimersByTimeAsync(8_000) })
      expect(scan.mock.calls[0][1].aborted).toBe(true)
    }
    expect(screen.getByText(mode === 'timeout' ? /Unable to read/ : /Possible glare/)).toBeVisible()
    expect(screen.getByRole('button',{name:'Preview'})).toBeEnabled()
    expect(perform).toHaveBeenCalledOnce()
    expect(perform).toHaveBeenCalledWith('upload',null,expect.any(AbortSignal),expect.any(File))
    expect(apply).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
    scan.mockRestore()
  }
})

it('asks for a preview when status after an uncertain replacement only proves a photo exists', async () => {
  const original = {version:'previous',expiresAt:253402300799}
  let status: PassportPhotoClient['status'] = original
  const perform = vi.fn(async (action:PhotoAction) => {
    if (action==='upload') {
      status=undefined
      throw new Error()
    }
    status=original
  })
  const client = {perform,get status(){return status}} as unknown as PassportPhotoClient
  render(<LocaleProvider><PassportPhotoPanel client={client} selfService person="Self" apply={vi.fn()} onLocked={vi.fn()} /></LocaleProvider>)
  await userEvent.upload(screen.getByLabelText('Choose photo'),new File(['source'],'test.jpg',{type:'image/jpeg'}))
  await userEvent.click(await screen.findByRole('button',{name:'Check photo status'}))
  expect(await screen.findByRole('button',{name:'Preview'})).toBeEnabled()
  expect(screen.queryByText(/retention policy/)).toBeNull()
  expect(screen.getByRole('alert')).toHaveTextContent(/preview/i)
  expect(perform).toHaveBeenCalledTimes(2)
})

it('holds a camera selection until self-service access resumes and uploads it once', async () => {
  const perform = vi.fn(async () => undefined)
  const client = {perform, scan:vi.fn().mockResolvedValue(undefined), status:{version:'stored',expiresAt:253402300799}} as unknown as PassportPhotoClient
  const panel = (paused:boolean) => <LocaleProvider><PassportPhotoPanel client={client} selfService
    paused={paused} person="Self" apply={vi.fn()} onLocked={vi.fn()} /></LocaleProvider>
  const {rerender} = render(panel(true))
  await userEvent.upload(screen.getByLabelText('Choose photo'),new File(['source'],'test.jpg',{type:'image/jpeg'}))
  expect(perform).not.toHaveBeenCalled()
  rerender(panel(false))
  await screen.findByText(/Unable to read/)
  rerender(panel(true))
  rerender(panel(false))
  expect(perform).toHaveBeenCalledOnce()
  expect(perform).toHaveBeenCalledWith('upload',null,expect.any(AbortSignal),expect.objectContaining({name:'photo.jpg'}))
})

it('does not offer suggestions from an unconfirmed replacement, even after the previous photo is found', async () => {
  const original = {version:'previous',expiresAt:253402300799}
  let status: PassportPhotoClient['status'] = original
  let fail!: (reason: Error) => void
  const upload = new Promise<void>((_, reject) => { fail = reject })
  const perform = vi.fn(async (action:PhotoAction) => {
    if (action==='upload') { status=undefined; return upload }
    status=original
  })
  const scan = vi.fn().mockResolvedValueOnce({family:'TEST',given:'SAMPLE',number:'TEST123',expiry:'2032-10-01'})
  const client = {scan,perform,get status(){return status}} as unknown as PassportPhotoClient
  render(<LocaleProvider><PassportPhotoPanel client={client} selfService person="Self" apply={vi.fn()} onLocked={vi.fn()} /></LocaleProvider>)
  await userEvent.upload(screen.getByLabelText('Choose photo'),new File(['source'],'test.jpg',{type:'image/jpeg'}))
  await waitFor(() => expect(perform).toHaveBeenCalledOnce())
  expect(scan).not.toHaveBeenCalled()
  expect(screen.queryByText('TEST123')).toBeNull()
  fail(Error('unconfirmed'))
  await userEvent.click(await screen.findByRole('button',{name:'Check photo status'}))
  await screen.findByRole('button',{name:'Preview'})
  expect(screen.queryByText('TEST123')).toBeNull()
  expect(screen.queryByRole('button',{name:'Use suggested values'})).toBeNull()
  expect(scan).not.toHaveBeenCalled()
})

it('explains multi-file rejection without starting a transfer', () => {
  const client = {status:{version:'new'},perform:vi.fn()} as unknown as PassportPhotoClient
  render(<LocaleProvider><PassportPhotoPanel client={client} selfService person="Self" apply={vi.fn()} onLocked={vi.fn()} /></LocaleProvider>)
  const file = new File(['source'],'test.jpg',{type:'image/jpeg'})
  fireEvent.drop(screen.getByTestId('file-upload-dropzone'), {dataTransfer: {files:[file,file]}})
  expect(screen.getByRole('alert')).toHaveTextContent('Choose one photo at a time.')
  expect(client.perform).not.toHaveBeenCalled()
})

it('retires the last confirmed suggestion if a multi-file replacement is rejected', async () => {
  const scan = vi.fn().mockResolvedValueOnce({family:'TEST',given:'SAMPLE',number:'TEST123',expiry:'2032-10-01'})
  const client = {scan,status:{version:'stored',expiresAt:253402300799},perform:vi.fn().mockResolvedValue(undefined)} as unknown as PassportPhotoClient
  render(<LocaleProvider><PassportPhotoPanel client={client} selfService person="Self" apply={vi.fn()} onLocked={vi.fn()} /></LocaleProvider>)
  const file = new File(['source'],'test.jpg',{type:'image/jpeg'})
  await userEvent.upload(screen.getByLabelText('Choose photo'),file)
  await screen.findByRole('button',{name:'Use suggested values'})
  fireEvent.drop(screen.getByTestId('file-upload-dropzone'), {dataTransfer: {files:[file,file]}})
  expect(screen.queryByText('TEST123')).toBeNull()
  expect(client.perform).toHaveBeenCalledOnce()
})

it.each(['photo-only','text-saved'])('finishes an upload without starting a scan after %s', async mode => {
  let finish!: () => void
  const perform = vi.fn(() => new Promise<void>(resolve => { finish = resolve }))
  const scan = vi.fn()
  const client = {perform,scan,status:{version:'stored',expiresAt:253402300799}} as unknown as PassportPhotoClient
  const panel = (revision:number) => <LocaleProvider><PassportPhotoPanel client={client} selfService
    person="Self" apply={mode === 'photo-only' ? undefined : vi.fn()} scanRevision={revision} onLocked={vi.fn()} /></LocaleProvider>
  const {rerender} = render(panel(0))
  await userEvent.upload(screen.getByLabelText('Choose photo'),new File(['fixture'],'test.jpg',{type:'image/jpeg'}))
  await waitFor(() => expect(perform).toHaveBeenCalledOnce())
  if (mode === 'text-saved') rerender(panel(1))
  await act(async () => finish())
  expect(await screen.findByRole('button',{name:'Preview'})).toBeEnabled()
  expect(scan).not.toHaveBeenCalled()
})
