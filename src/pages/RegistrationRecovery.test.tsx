import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { RegistrationWindows } from './RegistrationWindows'

vi.mock('./RegistrationFormPilot', () => ({
  RegistrationFormPilot: ({scheduled}:{scheduled:{refresh:(submitted:boolean)=>void}}) =>
    <button onClick={() => scheduled.refresh(true)}>Send once</button>,
}))

it('keeps the original submission locked through an early empty read and checks on return', async () => {
  const row = {eventId:crypto.randomUUID(),eventVersion:crypto.randomUUID(),title:'Example',
    mode:'live',layout:[],form:{},phase:'open',opensAt:'2026-01-01',closesAt:'2098-12-31T16:00:00Z'}
  const query = vi.fn().mockResolvedValue({managed:[],rows:[row]})
  const api = { query,desk:vi.fn(),decide:vi.fn(),reset:vi.fn(),review:vi.fn(),submit:vi.fn() }
  const client = {listRegistrationForms:vi.fn(),reviewRegistrationForm:vi.fn(),submitMyRegistration:vi.fn()}
  render(<RegistrationWindows owner="owner" send={vi.fn()} client={client} api={api} reload={vi.fn()} />)
  expect(await screen.findByText(/23:59:59/)).toBeVisible()
  fireEvent.click(await screen.findByText('Send once'))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.queryByText('Send once')).toBeNull()
  const entryId=crypto.randomUUID()
  query.mockResolvedValue({managed:[],rows:[{...row,receipt:{entryId,state:'pending',mode:'live',submittedAt:row.opensAt}}]})
  fireEvent(document,new Event('visibilitychange'))
  expect(await screen.findByText(new RegExp(entryId.slice(0,8),'i'))).toBeVisible()
  expect(screen.queryByText('Send once')).toBeNull()
  expect(api.submit).not.toHaveBeenCalled()
})
