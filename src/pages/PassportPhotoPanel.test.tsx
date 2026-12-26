import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import type { PassportPhotoClient, PhotoAction } from '../lib/member-details'
import { PassportPhotoPanel } from './PassportPhotoPanel'

vi.mock('@hallelujahhomechurch/passport-scanner', () => ({
  preparePassportPhoto: async () => new File(['normalized'], 'photo.jpg', {type:'image/jpeg'}),
}))
vi.mock('../lib/passport-scan', () => ({scanPassport: async () => undefined}))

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
  const client = {perform, get status(){return status}} as unknown as PassportPhotoClient
  render(<LocaleProvider><PassportPhotoPanel client={client} selfService person="Self" apply={vi.fn()} onLocked={vi.fn()} /></LocaleProvider>)
  expect(screen.getByText(/uploads it immediately/)).toBeVisible()
  await userEvent.upload(screen.getByLabelText('Choose photo'),new File(['source'],'private.jpg',{type:'image/jpeg'}))
  expect(await screen.findByText(/Unable to read/)).toBeVisible()
  await waitFor(()=>expect(perform).toHaveBeenCalledOnce())
  expect(perform).toHaveBeenCalledWith('upload',null,expect.any(AbortSignal),expect.objectContaining({name:'photo.jpg'}))
  if (mode==='interrupted') {
    expect(screen.getByRole('alert')).toHaveTextContent(/Result unknown/)
    expect(screen.queryByText(/retention policy/)).toBeNull()
  } else {
    expect(screen.getByText(/retention policy/)).toBeVisible()
    expect(screen.getByRole('button',{name:'Preview'})).toBeEnabled()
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
  const client = {perform, status:{version:'new'}} as unknown as PassportPhotoClient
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
