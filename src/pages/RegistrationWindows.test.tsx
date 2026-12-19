import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RegistrationWindows } from './RegistrationWindows'

const event = {
  title: 'Annual event', eventId: crypto.randomUUID(), eventVersion: crypto.randomUUID(),
  opensAt: '2097-12-21T04:00:00Z', closesAt: '2097-12-30T16:00:00Z', endsAt: '2098-04-08T16:00:00Z',
  phase: 'scheduled', paused: false, trialVersion: crypto.randomUUID(), trialCount: 1, liveCount: 0,
}
const row = {
  entryId: crypto.randomUUID(), entryVersion: crypto.randomUUID(), state: 'pending',
  mode: 'trial', name: 'Example tester', answers: [{ label: 'First visit', value: 'Yes' }],
}
function show(manager: boolean, selectedEvent?: string) {
  const api = {
    query: vi.fn().mockResolvedValue({ managed: manager ? [event] : [], rows: [{ ...event, mode: 'none', layout: [] }, ...(selectedEvent ? [{ ...event, eventId: crypto.randomUUID(), title: 'Another conference', mode: 'none', layout: [] }] : [])] }),
    desk: vi.fn().mockImplementation(async ({ mode }) => mode === 'trial' ? { rows: [row], total: 1 } : { rows: [], total: 0 }),
    decide: vi.fn(), reset: vi.fn(), review: vi.fn(), submit: vi.fn(),
  }
  const client = { listRegistrationForms: vi.fn(), reviewRegistrationForm: vi.fn(), submitMyRegistration: vi.fn() }
  render(<RegistrationWindows selectedEvent={selectedEvent} owner="owner" send={vi.fn()} client={client} api={api} reload={vi.fn()} />)
  return api
}
afterEach(() => {
  vi.restoreAllMocks()
  history.replaceState(null, '', '/')
})

it('shows the schedule but no trial or management actions to a regular member', async () => {
  const api = show(false)
  expect(await screen.findByText('Not open yet')).toBeVisible()
  expect(screen.queryByText(/Registration management/)).toBeNull()
  expect(screen.queryByText('Use my member details')).toBeNull()
  expect(api.desk).not.toHaveBeenCalled()
})

it('keeps trial decisions and clearing restricted to the selected desk', async () => {
  history.replaceState(null, '', '#event-' + event.eventId)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const api = show(true)
  const desk = await screen.findByRole('button', { name: /Registration management/ })
  expect(api.desk).not.toHaveBeenCalled()
  fireEvent.click(desk)
  await waitFor(() => expect(api.desk).toHaveBeenCalledWith({ eventId: event.eventId, mode: 'live', page: 1, size: 20 }, expect.any(AbortSignal)))
  fireEvent.click(await screen.findByText('Trial registration (1)'))
  expect(await screen.findByText('First visit · Yes')).toBeVisible()
  fireEvent.click(screen.getByText('Approve'))
  await waitFor(() => expect(api.decide).toHaveBeenCalledWith({
    eventId: event.eventId, entryId: row.entryId, entryVersion: row.entryVersion, mode: 'trial', decision: 'approve',
  }))
  await waitFor(() => expect(api.query).toHaveBeenCalledTimes(2))
  confirm.mockReturnValue(false)
  fireEvent.click(await screen.findByText('Clear trials'))
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Annual event · 1 · '))
  expect(api.reset).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Registration (0)'))
  await waitFor(() => expect(api.desk).toHaveBeenLastCalledWith({ eventId: event.eventId, mode: 'live', page: 1, size: 20 }, expect.any(AbortSignal)))
  expect(screen.queryByText('Clear trials')).toBeNull()
  expect(screen.queryByText('First visit · Yes')).toBeNull()
})

it('does not request staff answers when a manager opens their personal event link', async () => {
  history.replaceState(null, '', '#event-' + event.eventId)
  try {
    const api = show(true)
    expect(await screen.findByText('Not open yet')).toBeVisible()
    expect(document.getElementById('event-' + event.eventId)).toBeInTheDocument()
    expect(api.desk).not.toHaveBeenCalled()
  } finally { history.replaceState(null, '', '/') }
})

it.each([true,false])('only focuses an assigned desk and waits for a click before loading answers (%s)', async assigned => {
  const id = 'desk-' + event.eventId
  history.replaceState(null, '', '#' + id)
  const api = show(assigned)
  await screen.findByText('Not open yet')
  if (assigned) {
    expect(document.getElementById(id)).toHaveFocus()
    expect(api.desk).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Registration management/ }))
    await waitFor(() => expect(api.desk).toHaveBeenCalledWith(expect.objectContaining({eventId:event.eventId, mode:'live'}),expect.any(AbortSignal)))
  } else {
    expect(document.getElementById(id)).toBeNull()
    expect(api.desk).not.toHaveBeenCalled()
  }
})

it('allows only one scheduled editor to own navigation protection at a time',async()=>{
  const first = {...event,mode:'trial',layout:[],form:{ID:crypto.randomUUID(),Pages:[]}}
  const api = {
    query:vi.fn().mockResolvedValue({managed:[],rows:[first,{...first,eventId:crypto.randomUUID(),title:'Second'}]}),
    desk:vi.fn(),decide:vi.fn(),reset:vi.fn(),review:vi.fn(),submit:vi.fn(),
  }
  const client = {listRegistrationForms:vi.fn(),reviewRegistrationForm:vi.fn(),submitMyRegistration:vi.fn()}
  render(<RegistrationWindows owner="owner" send={()=>new Promise(()=>{})} hasAuthenticator client={client} api={api} reload={vi.fn()} />)
  const start = await screen.findAllByText('Use my member details')
  expect(start).toHaveLength(2)
  fireEvent.click(start[0])
  expect(screen.getByRole('button',{name:'Use my member details'})).toBeDisabled()
  fireEvent.click(screen.getByRole('button',{name:'Clear and close'}))
  expect(screen.getAllByRole('button',{name:'Use my member details'}).every(button=>!button.hasAttribute('disabled'))).toBe(true)
})

vi.mock('../components/AnnualTicket', () => ({
  AnnualTicket: ({ eventId, entryId }: { eventId: string; entryId: string }) => <span>{eventId}/{entryId}</span>,
}))

it.each([
  ['closed', 'live', 'pending', true, true],
  ['closed', 'live', 'confirmed', true, true],
  ['paused', 'live', 'pending', true, false],
  ['open', 'trial', 'pending', true, false],
  ['closed', 'live', 'canceled', true, false],
  ['closed', 'live', 'confirmed', false, false],
] as const)('binds ticket follow-up to the original receipt (%s %s %s %s)', async (phase, mode, state, ticketFollowUp, visible) => {
  const receipt = { ...row, mode, state, submittedAt: event.opensAt }
  const api = {
    query: vi.fn().mockResolvedValue({ managed: [], rows: [{ ...event, phase, mode: 'none', layout: [], receipt, ticketFollowUp }] }),
    desk: vi.fn(), decide: vi.fn(), reset: vi.fn(), review: vi.fn(), submit: vi.fn(),
  }
  const client = { listRegistrationForms: vi.fn(), reviewRegistrationForm: vi.fn(), submitMyRegistration: vi.fn() }
  render(<RegistrationWindows owner="owner" send={vi.fn()} client={client} api={api} reload={vi.fn()} />)
  await screen.findByText(event.title)
  expect(Boolean(screen.queryByText(event.eventId + '/' + row.entryId))).toBe(visible)
  expect(api.submit).not.toHaveBeenCalled()
})

it('offers a dependent supplement even when the applicant booked independently',async()=>{
  const receipt = { ...row, mode:'live', submittedAt:event.opensAt }
  const api = {
    query:vi.fn().mockResolvedValue({managed:[],rows:[{...event,phase:'closed',mode:'none',layout:[],receipt,dependentTicketSubjects:[crypto.randomUUID()]}]}),
    desk: vi.fn(), decide: vi.fn(), reset: vi.fn(), review: vi.fn(), submit: vi.fn(),
  }
  const client = {listRegistrationForms:vi.fn(),reviewRegistrationForm:vi.fn(),submitMyRegistration:vi.fn()}
  render(<RegistrationWindows owner="owner" send={vi.fn()} client={client} api={api} reload={vi.fn()} />)
  expect(await screen.findByText(event.eventId + '/' + row.entryId)).toBeVisible()
})

it('shows only the chosen event and leaves staff tools on the desk', async () => {
  const api = show(true, event.eventId)
  expect(await screen.findByText('Annual event')).toBeVisible()
  expect(screen.queryByText('Another conference')).toBeNull()
  expect(screen.queryByRole('button', { name: /Registration management/ })).toBeNull()
  expect(api.desk).not.toHaveBeenCalled()
})
