import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { PassportScan } from './PassportScan'
import { scanPassport } from '../lib/passport-scan'

vi.mock('../lib/passport-scan', () => ({scanPassport:vi.fn()}))
const reading = {family:'EXAMPLE',given:'NAME',number:'TEST123',expiry:'2030-01-01'}

it('applies once to the latest available editor after explicit acceptance',async()=>{
  const file = new File(['fixture'],'example.jpg')
  vi.mocked(scanPassport).mockResolvedValueOnce(reading)
  const first = vi.fn()
  const latest = vi.fn()
  const view = (apply:typeof first, disabled:boolean) =>
    <LocaleProvider><PassportScan file={file} apply={apply} disabled={disabled}/></LocaleProvider>
  const {rerender} = render(view(first,true))
  await screen.findByText(/Waiting for the form/)
  expect(first).not.toHaveBeenCalled()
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
  vi.mocked(scanPassport).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve})).mockResolvedValueOnce(undefined)
  const apply = vi.fn()
  const view = (file:File) => <LocaleProvider><PassportScan file={file} apply={apply} disabled={false}/></LocaleProvider>
  const {rerender}=render(view(new File(['a'],'first.jpg')))
  await waitFor(()=>expect(finish).toBeDefined())
  rerender(view(new File(['b'],'second.jpg')))
  await screen.findByText(/Unable to read/)
  await act(async()=>finish(reading))
  expect(apply).not.toHaveBeenCalled()
})
it('does not offer unvalidated text on failure',async()=>{
  vi.mocked(scanPassport).mockRejectedValueOnce(new Error('private'))
  const file = new File(["test"],"synthetic.jpg")
  const apply = vi.fn()
  render(<PassportScan file={file} apply={apply} disabled={false}/>)
  await screen.findByText(/Unable to read/)
  expect(screen.queryByText(/private/)).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
  expect(apply).not.toHaveBeenCalled()
})
