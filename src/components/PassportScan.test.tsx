import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { it, expect, vi } from 'vitest'
import { PassportScan } from './PassportScan'
import { scanPassport } from '../lib/passport-scan'

vi.mock('../lib/passport-scan',()=>({scanPassport:vi.fn()}))
const file = new File(['test'],'synthetic.jpg')
const reading = {family:'TEST',given:'ALICE',number:'000000000',expiry:'2030-01-01'}

it('requires explicit review and applies at most once',async()=>{
  vi.mocked(scanPassport).mockResolvedValueOnce(reading)
  const apply = vi.fn()
  render(<PassportScan file={file} apply={apply} disabled={false}/>)
  expect(await screen.findByText('TEST, ALICE')).toBeInTheDocument()
  expect(apply).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button'))
  expect(apply).toHaveBeenCalledWith(reading)
  expect(screen.queryByText(reading.number)).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})

it('does not offer unvalidated text on failure',async()=>{
  vi.mocked(scanPassport).mockRejectedValueOnce(new Error('private'))
  const apply = vi.fn()
  render(<PassportScan file={file} apply={apply} disabled={false}/>)
  await screen.findByText(/Unable to read/)
  expect(screen.queryByText(/private/)).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
  expect(apply).not.toHaveBeenCalled()
})
