import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { AnnualTicket } from './AnnualTicket'

const { ticket, read, patch } = vi.hoisted(() => ({ticket:vi.fn(), read:vi.fn(),patch:vi.fn()}))
vi.mock('../lib/member-details', () => ({
  MemberSubjectClient:class { binding='session'; annualTicket=ticket; registrationSubjects=async()=>[{subjectId:'self'}] },
  MemberSectionClient:class { binding='session'; read=read; patch=patch },
}))

const props = {owner:'owner',send:vi.fn(),eventId:crypto.randomUUID(),entryId:crypto.randomUUID()}
const status = {entryId:props.entryId,revision:crypto.randomUUID(),state:'missing',until:'2099-01-01T00:00:00Z'}
const version = crypto.randomUUID()
beforeEach(() => {
  ticket.mockReset().mockResolvedValueOnce(status)
  read.mockReset().mockResolvedValue({etag:'"'+version+'"',values:{passportFamilyName:'SAMPLE',passportGivenName:'PERSON',passportNumber:'DEMO123',passportExpiry:'2030-01-01',nationality:'TWN',issuingCountry:'TWN'}})
})

async function fill() {
  render(<AnnualTicket {...props}/>)
  fireEvent.click(await screen.findByText('Add passport details'))
  expect(read).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Load or enter my passport details'))
  expect(await screen.findByLabelText('Passport number')).toHaveValue('DEMO123')
  fireEvent.click(screen.getByText('Confirm passport details'))
  const submit=await screen.findByText('Authorize and submit')
  expect(submit.closest('button')).toBeDisabled()
  expect(screen.queryByDisplayValue('DEMO123')).toBeNull()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.change(screen.getByLabelText('Authenticator code'),{target:{value:'123456'}})
  fireEvent.click(submit)
  fireEvent.click(submit)
}
it('uses the existing entry only once and clears the passport before submitting',async()=>{
  ticket.mockResolvedValueOnce({...status,state:'review',revision:crypto.randomUUID()})
  await fill()
  expect(await screen.findByText('Awaiting staff review')).toBeVisible()
  expect(ticket).toHaveBeenCalledTimes(2)
  expect(ticket).toHaveBeenLastCalledWith(props.eventId,props.entryId,expect.any(AbortSignal),{travelVersion:version,revision:status.revision,code:'123456',delegateToOffice:true})
})
it('only queries the original record after a lost response',async()=>{
  ticket.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({...status,state:'review'})
  await fill()
  fireEvent.click(await screen.findByRole('button',{name:/refresh/i}))
  await waitFor(()=>expect(ticket).toHaveBeenCalledTimes(3))
  expect(ticket.mock.calls[2]).toHaveLength(3)
  expect(await screen.findByText('Awaiting staff review')).toBeVisible()
})

it('keeps a closed supplement read-only without opening the passport editor',async()=>{
  ticket.mockReset().mockResolvedValue({...status,until:'2020-01-01T00:00:00Z'})
  render(<AnnualTicket {...props}/>)
  expect(await screen.findByText('The document deadline has passed')).toBeVisible()
  expect(screen.queryByText('Authorize and submit')).toBeNull()
  expect(read).not.toHaveBeenCalled()
})

it('keeps a dependent on the original entry without opening the applicant passport',async()=>{
  const dependent = crypto.randomUUID()
  const person = {...status,participant:'Example Child'}
  ticket.mockReset().mockResolvedValueOnce(person).mockResolvedValueOnce({...person,state:'review',revision:crypto.randomUUID()})
  render(<AnnualTicket {...props} dependent={dependent}/>)
  expect(await screen.findByText('Example Child')).toBeVisible()
  fireEvent.click(screen.getByText('Add passport details'))
  for (const [label,value] of Object.entries({'Passport surname':'SAMPLE','Passport given names':'CHILD','Passport number':'DEMO123','Expiry (YYYY-MM-DD)':'2035-01-01',Nationality:'TWN','Issuing country':'TWN'})) {
    fireEvent.change(screen.getByLabelText(label),{target:{value}})
  }
  fireEvent.click(screen.getByText('Confirm passport details'))
  fireEvent.click(await screen.findByRole('checkbox'))
  fireEvent.change(screen.getByLabelText('Authenticator code'),{target:{value:'123456'}})
  fireEvent.click(screen.getByText('Authorize and submit'))
  expect(await screen.findByText('Awaiting staff review')).toBeVisible()
  expect(ticket).toHaveBeenLastCalledWith(props.eventId,props.entryId,expect.any(AbortSignal),expect.objectContaining({passport:expect.objectContaining({passportNumber:'DEMO123'}),revision:status.revision}),dependent)
  expect(read).not.toHaveBeenCalled()
})

it('supports blank entry without profile access and clears a confirmed draft on cancel',async()=>{
  render(<AnnualTicket {...props}/>)
  const start = await screen.findByText('Enter manually for this event only')
  fireEvent.click(start)
  for (const [label,value] of Object.entries({'Passport surname':'SAMPLE','Passport given names':'PERSON','Passport number':'DEMO123','Expiry (YYYY-MM-DD)':'2035-01-01',Nationality:'TWN','Issuing country':'TWN'})) {
    fireEvent.change(screen.getByLabelText(label),{target:{value}})
  }
  fireEvent.click(screen.getByText('Confirm passport details'))
  fireEvent.click(await screen.findByText('Cancel and clear'))
  fireEvent.click(screen.getByText('Enter manually for this event only'))
  expect(screen.getByLabelText('Passport number')).toHaveValue('')
  expect(ticket).toHaveBeenCalledTimes(1)
  expect(read).not.toHaveBeenCalled()
})

it('prevents switching people during a profile write and releases after acknowledgement',async()=>{
  let resolve!: (value:{version:string})=>void
  const pending = new Promise<{version:string}>(done=>{resolve=done})
  patch.mockReturnValueOnce(pending)
  ticket.mockResolvedValueOnce({...status,participant:'Example Guest'})
  render(<><AnnualTicket {...props}/><AnnualTicket {...props} dependent={crypto.randomUUID()}/></>)
  const buttons=await screen.findAllByText('Add passport details')
  fireEvent.click(buttons[0])
  fireEvent.click(screen.getByText('Load or enter my passport details'))
  fireEvent.change(await screen.findByLabelText('Passport number'),{target:{value:'DEMO002'}})
  fireEvent.click(screen.getByText('Save to my profile and confirm'))
  await waitFor(()=>expect(patch).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByText('Add passport details'))
  expect(screen.getByDisplayValue('DEMO002')).toBeDisabled()
  resolve({version:crypto.randomUUID()})
  expect(await screen.findByText('Authorize and submit')).toBeVisible()
  fireEvent.click(screen.getByText('Add passport details'))
  expect(screen.getByLabelText('Passport number')).toHaveValue('')
  expect(screen.queryByText('Authorize and submit')).toBeNull()
})
