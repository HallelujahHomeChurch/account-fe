import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { PassportScan } from './PassportScan'
import { MemberDetailsError, type PassportPhotoClient } from '../lib/member-details'

const scan = vi.fn<PassportPhotoClient['scan']>()
const props = {client:{scan},onLocked:vi.fn(),onChanged:vi.fn(),version:'current'}
const reading = {family:'EXAMPLE',given:'NAME',number:'TEST123',expiry:'2030-01-01'}

it('applies once to the latest available editor after explicit acceptance',async()=>{
  scan.mockResolvedValueOnce(reading)
  const first = vi.fn()
  const latest = vi.fn()
  const view = (apply:typeof first, disabled:boolean) =>
    <LocaleProvider><PassportScan {...props} apply={apply} disabled={disabled}/></LocaleProvider>
  const {rerender} = render(view(first,true))
  await screen.findByText(/Waiting for the form/)
  expect(first).not.toHaveBeenCalled()
  expect(scan).toHaveBeenCalledWith(props.version, expect.any(AbortSignal))
  rerender(view(latest,false))
  const accept=await screen.findByRole('button',{name:'Use suggested values'})
  expect(latest).not.toHaveBeenCalled()
  fireEvent.click(accept)
  await screen.findByText(/Only empty fields were filled/)
  expect(latest).toHaveBeenCalledWith(reading)
  expect(screen.queryByRole('button')).toBeNull()
  rerender(view(first,false))
  expect(latest).toHaveBeenCalledOnce()
  expect(first).not.toHaveBeenCalled()
})

it('discards a late result when the user selects another photo',async()=>{
  let finish!: (value:typeof reading)=>void
  scan.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve})).mockResolvedValueOnce(undefined)
  const apply = vi.fn()
  const view = (version:string) => <LocaleProvider><PassportScan {...props} version={version} apply={apply} disabled={false}/></LocaleProvider>
  const {rerender}=render(view('first'))
  await waitFor(()=>expect(finish).toBeDefined())
  expect(screen.getByRole('status')).toHaveTextContent('Reading passport')
  rerender(view('second'))
  await screen.findByText(/Unable to read/)
  await act(async()=>finish(reading))
  expect(apply).not.toHaveBeenCalled()
})

it.each([401,403,412])('checks access or retires a stale version on %s',async status=>{
  scan.mockRejectedValueOnce(new MemberDetailsError('unavailable', status))
  render(<PassportScan {...props} apply={vi.fn()} disabled={false}/>)
  await waitFor(() => expect(status === 412 ? props.onChanged : props.onLocked).toHaveBeenCalled())
  expect(screen.queryByRole('button')).toBeNull()
})

it('keeps skipped suggestions out of the form',async()=>{
  scan.mockResolvedValueOnce(reading)
  const apply = vi.fn()
  render(<LocaleProvider><PassportScan {...props} apply={apply} disabled={false}/></LocaleProvider>)
  fireEvent.click(await screen.findByRole('button',{name:'Skip suggestions'}))
  expect(screen.queryByText(reading.number)).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
  expect(apply).not.toHaveBeenCalled()
})

it('does not offer unvalidated text on failure',async()=>{
  scan.mockRejectedValueOnce(new Error('private'))
  const apply = vi.fn()
  render(<PassportScan {...props} apply={apply} disabled={false}/>)
  await screen.findByText(/Unable to read/)
  expect(screen.queryByText(/private/)).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
  expect(apply).not.toHaveBeenCalled()
})

it.each(['glare','shadow'] as const)('shows %s only on the failed file without adding controls', async issue => {
  scan.mockResolvedValueOnce(issue).mockResolvedValueOnce(reading)
  const apply = vi.fn()
  const view = (version:string) => <LocaleProvider><PassportScan {...props} version={version} apply={apply} disabled={false}/></LocaleProvider>
  const {rerender} = render(view('first'))
  expect(await screen.findByText(new RegExp(issue))).toHaveAttribute('role','status')
  expect(screen.queryByRole('button')).toBeNull()
  rerender(view('second'))
  expect(screen.queryByText(new RegExp(issue))).toBeNull()
  await screen.findByRole('button',{name:'Use suggested values'})
  expect(apply).not.toHaveBeenCalled()
})
