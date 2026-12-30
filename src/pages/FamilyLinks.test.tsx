import { FamilyDiscoveryRow } from '../components/FamilyDiscoveryRow'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { FamilyLinks } from './FamilyLinks'
import { FamilyContactPicker } from '../components/FamilyContactPicker'

const linkId = crypto.randomUUID()
const other = crypto.randomUUID()
const pending = crypto.randomUUID()
const linked = { state: 'linked', linkId, displayName: 'First', autoJoin: true, mutualAutoJoin: true }
const invitation = { ...linked, linkId: pending, displayName: 'Pending', state: 'confirm', expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString() }
const contact = { name: 'Example Contact', mobile: '+886900000000' }

function setup() {
  const client = {
    listMyFamilyRequests: vi.fn(), submitFamilyRequest: vi.fn(), listFamilyRequests: vi.fn(), reviewFamilyRequest: vi.fn(),
    searchFamily: vi.fn().mockResolvedValue([]),
    listFamilyLinks: vi.fn().mockResolvedValue({items: [linked, {...linked, linkId: other, displayName: 'Second'}, invitation]}),
    changeFamilyLink: vi.fn().mockResolvedValue({ok: true}),
  }
  const contacts = {
    list: vi.fn().mockResolvedValue([
      {linkId, sharing: false, available: true},
      {linkId: other, sharing: true, available: false},
      {linkId: pending, sharing: false, available: true},
    ]),
    set: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(contact),
  }
  return { client, contacts }
}
async function click(name: string) {
  await userEvent.click(await screen.findByRole('button', {name}))
}

it('uses independent opt-in on each invitation and confirmation, and refreshes the pending count', async () => {
  const {client, contacts} = setup()
  const count = vi.fn()
  render(<FamilyLinks client={client} contacts={contacts} onPendingChange={count}/>)
  await click('Invite family')
  await waitFor(() => expect(count).toHaveBeenLastCalledWith(1))
  expect(screen.getByText(/accept within 7 days.*email notification/)).toBeVisible()
  expect(screen.getByRole('switch')).not.toBeChecked()
  fireEvent.change(screen.getByLabelText(/Family member’s email/),{target:{value:'test@example.invalid'}})
  await userEvent.click(screen.getByRole('switch'))
  await click('Send invitation')
  expect(client.changeFamilyLink).toHaveBeenCalledWith({action: 'invite_email',email:'test@example.invalid',shareContact:true},expect.any(AbortSignal))
  await click('Accept')
  expect(screen.getByRole('switch')).not.toBeChecked()
  client.listFamilyLinks.mockResolvedValueOnce({items:[linked]})
  await click('Confirm link')
  expect(client.changeFamilyLink).toHaveBeenLastCalledWith({action:'confirm',linkId:pending},expect.any(AbortSignal))
  await waitFor(() => expect(count).toHaveBeenLastCalledWith(0))
  expect(contacts.get).not.toHaveBeenCalled()
})

it('reads my sharing choice for this link and lets me revoke it without unlinking', async () => {
  const {client,contacts} = setup()
  render(<FamilyLinks client={client} contacts={contacts}/>)
  const row = await screen.findByRole('region',{name:'Second'})
  await userEvent.click(within(row).getByRole('button',{name:/Manage/}))
  expect(await screen.findByRole('switch',{name:/Let this person/})).toBeChecked()
  await userEvent.click(screen.getByRole('switch',{name:/Let this person/}))
  await click('Save sharing')
  expect(contacts.set).toHaveBeenCalledExactlyOnceWith(other,false,expect.any(AbortSignal))
  expect(client.changeFamilyLink).not.toHaveBeenCalled()
  expect(contacts.get).not.toHaveBeenCalled()
})

it('only shows consenting linked family, then asks before replacing and reads just the chosen contact', async () => {
  const {client, contacts} = setup()
  const onPick = vi.fn()
  render(<FamilyContactPicker {...{client,contacts,onPick}} disabled={false} hasValues/>)
  expect(contacts.list).not.toHaveBeenCalled()
  await click('Choose family member')
  expect(await screen.findByText('First')).toBeVisible()
  expect(screen.queryByText('Second')).toBeNull()
  expect(screen.queryByText('Pending')).toBeNull()
  expect(document.body.textContent).not.toContain(contact.mobile)
  await click('Use contact')
  expect(contacts.get).not.toHaveBeenCalled()
  await click('Replace contact')
  expect(contacts.get).toHaveBeenCalledExactlyOnceWith(linkId,expect.any(AbortSignal))
  expect(onPick).toHaveBeenCalledExactlyOnceWith(linkId,contact)
})

it('ignores a late contact response after dismissal', async () => {
  const {client,contacts} = setup()
  const onPick = vi.fn()
  let resolve!: (value: typeof contact) => void
  contacts.get.mockReturnValue(new Promise<typeof contact>(done => { resolve = done }))
  render(<FamilyContactPicker {...{client,contacts,onPick}} disabled={false} hasValues={false}/>)
  await click('Choose family member')
  await click('Use contact')
  await click('Cancel')
  expect(contacts.get.mock.calls[0][1].aborted).toBe(true)
  await act(async()=>resolve(contact))
  expect(onPick).not.toHaveBeenCalled()
})

it('keeps manual entry available after consent withdrawal or a failed read', async () => {
  const {client,contacts} = setup()
  const onPick = vi.fn()
  contacts.get.mockRejectedValue({status:403})
  render(<FamilyContactPicker {...{client,contacts,onPick}} disabled={false} hasValues={false}/>)
  await click('Choose family member')
  await click('Use contact')
  expect(await screen.findByRole('alert')).toHaveTextContent(/manually/)
  expect(onPick).not.toHaveBeenCalled()
  expect(contacts.get).toHaveBeenCalledTimes(1)
})

it('closes an open invitation at expiry, clears the badge and leaves confirmed family visible', async () => {
  const {client,contacts} = setup()
  const count = vi.fn()
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','Date']})
  try {
    client.listFamilyLinks.mockResolvedValue({items:[linked,{...invitation, expiresAt:new Date(Date.now()+20000).toISOString()}]})
    await act(async () => { render(<FamilyLinks client={client} contacts={contacts} onPendingChange={count}/>) })
    fireEvent.click(screen.getByRole('button',{name:'Accept'}))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(count).toHaveBeenLastCalledWith(1)
    await act(async () => vi.advanceTimersByTimeAsync(21000))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText(/An invitation expired/)).toBeVisible()
    expect(screen.getByText('First')).toBeVisible()
    expect(count).toHaveBeenLastCalledWith(0)
    expect(client.changeFamilyLink).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('does not carry sharing consent to a corrected email address', async () => {
  const {client,contacts} = setup()
  render(<FamilyLinks client={client} contacts={contacts}/>)
  await click('Invite family')
  const input = screen.getByLabelText(/Family member’s email/)
  fireEvent.change(input,{target:{value:'first@example.invalid'}})
  await userEvent.click(screen.getByRole('switch'))
  fireEvent.change(input,{target:{value:'other@example.invalid'}})
  expect(screen.getByRole('switch')).not.toBeChecked()
  await click('Send invitation')
  expect(client.changeFamilyLink).toHaveBeenCalledExactlyOnceWith(
    {action:'invite_email',email:'other@example.invalid'},expect.any(AbortSignal))
})

it('shows how the sender described me and saves the relationship from my perspective', async () => {
  const {client,contacts} = setup()
  client.listFamilyLinks.mockResolvedValue({items:[{...invitation,invitedAs:'mother'}]})
  render(<FamilyLinks client={client} contacts={contacts}/>)
  await click('Accept')
  expect(await screen.findByText('Mother',{selector:'bdi'})).toBeVisible()
  await userEvent.click(screen.getByRole('button',{name:/They are my/}))
  await userEvent.click(await screen.findByRole('option',{name:'Son'}))
  await click('Confirm link')
  expect(client.changeFamilyLink).toHaveBeenCalledWith({action:'confirm',linkId:pending,relationship:'son'},expect.any(AbortSignal))
})

it('suggests spouse without enabling contact sharing', async () => {
  const {client,contacts} = setup()
  client.listFamilyLinks.mockResolvedValue({items:[{...invitation,invitedAs:'spouse'}]})
  render(<FamilyLinks client={client} contacts={contacts}/>)
  await click('Accept')
  await click('Confirm link')
  expect(client.changeFamilyLink).toHaveBeenCalledWith({action:'confirm',linkId:pending,relationship:'spouse'},expect.any(AbortSignal))
})

it('lets an existing link add a custom label without changing contact consent', async () => {
  const {client,contacts} = setup()
  render(<FamilyLinks client={client} contacts={contacts}/>)
  const row = await screen.findByRole('region',{name:'First'})
  await userEvent.click(within(row).getByRole('button',{name:/Manage/}))
  await userEvent.click(await screen.findByRole('button',{name:/They are my/}))
  await userEvent.click(await screen.findByRole('option',{name:'Other'}))
  fireEvent.change(await screen.findByLabelText('Custom relationship'),{target:{value:'Aunt'}})
  await click('Save relationship')
  expect(client.changeFamilyLink).toHaveBeenCalledWith({action:'relationship',linkId,relationship:'other:Aunt'},expect.any(AbortSignal))
  expect(contacts.set).not.toHaveBeenCalled()
})

it('sends the selected relationship without opting in to contact sharing', async () => {
  const {client,contacts} = setup()
  render(<FamilyLinks client={client} contacts={contacts}/>)
  await click('Invite family')
  fireEvent.change(screen.getByLabelText(/Family member’s email/),{target:{value:'family@example.invalid'}})
  await userEvent.click(screen.getByRole('button',{name:/They are my/}))
  await userEvent.click(await screen.findByRole('option',{name:'Mother'}))
  await click('Send invitation')
  expect(client.changeFamilyLink).toHaveBeenCalledWith({action:'invite_email',email:'family@example.invalid',relationship:'mother'},expect.any(AbortSignal))
})

it('searches only after two characters, binds consent to the chosen person and submits a token', async () => {
  const {client,contacts} = setup()
  const token = crypto.randomUUID()
  client.listFamilyLinks.mockResolvedValue({items:[],discoverable:false})
  client.searchFamily.mockResolvedValue([{nickname:'小安',maskedEmail:'a***@e***',token}])
  render(<FamilyLinks client={client} contacts={contacts}/>)
  await screen.findByText('Invite family')
  expect(screen.queryByRole('switch',{name:/Allow other/})).toBeNull()
  await click('Invite family')
  const field = screen.getByLabelText(/Family member’s email/)
  fireEvent.change(field,{target:{value:'小'}})
  await new Promise(resolve => setTimeout(resolve,400))
  expect(client.searchFamily).not.toHaveBeenCalled()
  fireEvent.change(field,{target:{value:'小安'}})
  await userEvent.click(await screen.findByRole('button',{name:/小安/}))
  expect(client.searchFamily).toHaveBeenCalledWith('小安',expect.any(AbortSignal))
  expect(client.changeFamilyLink).not.toHaveBeenCalled()
  await click('Send invitation')
  expect(client.changeFamilyLink).toHaveBeenCalledWith({action:'invite_choice',token},expect.any(AbortSignal))
})

it('keeps full email entry independent of nickname discovery',async()=>{
  const {client} = setup()
  client.listFamilyLinks.mockResolvedValue({items:[],discoverable:false})
  render(<FamilyLinks client={client}/>)
  await click('Invite family')
  fireEvent.change(screen.getByLabelText(/Family member’s email/),{target:{value:'name@example.invalid'}})
  await click('Send invitation')
  expect(client.searchFamily).not.toHaveBeenCalled()
  expect(client.changeFamilyLink).toHaveBeenCalledWith({action:'invite_email',email:'name@example.invalid'},expect.any(AbortSignal))
})

it('reads and verifies the independent discovery preference',async()=>{
  const {client} = setup()
  client.listFamilyLinks.mockResolvedValueOnce({items:[],discoverable:false}).mockResolvedValue({items:[],discoverable:true})
  render(<FamilyDiscoveryRow client={client}/>)
  const toggle = await screen.findByRole('switch',{name:/Allow other/})
  expect(toggle).not.toBeChecked()
  expect(client.changeFamilyLink).not.toHaveBeenCalled()
  await userEvent.click(toggle)
  expect(await screen.findByRole('switch',{name:/Allow other/})).toBeChecked()
  expect(client.changeFamilyLink).toHaveBeenCalledWith({action:'discoverability',discoverable:true},expect.any(AbortSignal))
})

it('drops a late search result after the input becomes a full address',async()=>{
  const {client} = setup()
  client.listFamilyLinks.mockResolvedValue({items:[],discoverable:false})
  let complete!: (rows: unknown[]) => void
  client.searchFamily.mockReturnValue(new Promise<unknown[]>(resolve => { complete = resolve }))
  render(<FamilyLinks client={client}/>)
  await click('Invite family')
  const field = screen.getByLabelText(/Family member’s email/)
  fireEvent.change(field,{target:{value:'小安'}})
  await waitFor(()=>expect(client.searchFamily).toHaveBeenCalledOnce())
  fireEvent.change(field,{target:{value:'other@example.invalid'}})
  await act(async()=>complete([{nickname:'小安',maskedEmail:'a***@e***',token:linkId}]))
  expect(screen.queryByRole('button',{name:/小安/})).toBeNull()
  await click('Send invitation')
  expect(client.changeFamilyLink).toHaveBeenCalledWith({action:'invite_email',email:'other@example.invalid'},expect.any(AbortSignal))
})

it('offers a read-only retry when a privacy change cannot be confirmed',async()=>{
  const {client} = setup()
  client.listFamilyLinks.mockResolvedValueOnce({items:[],discoverable:true}).mockResolvedValue({items:[],discoverable:false})
  client.changeFamilyLink.mockRejectedValueOnce(new Error())
  render(<FamilyDiscoveryRow client={client}/>)
  await userEvent.click(await screen.findByRole('switch'))
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByRole('switch')).toBeNull()
  await userEvent.click(screen.getByRole('button',{name:'Reload'}))
  expect(await screen.findByRole('switch')).not.toBeChecked()
  expect(client.changeFamilyLink).toHaveBeenCalledTimes(1)
})

it('searches partial email and separates inbox, confirmed family and sent receipts',async()=>{
  const {client}=setup()
  const sent={...invitation,linkId:crypto.randomUUID(),state:'waiting',outgoing:true,displayName:'Sample',maskedEmail:'t***@e***'}
  client.listFamilyLinks.mockResolvedValue({items:[sent,linked,invitation],discoverable:true})
  client.searchFamily.mockResolvedValue([{token:other,nickname:'Sample',maskedEmail:'t***@e***'}])
  const onPendingChange=vi.fn()
  render(<FamilyLinks client={client} onPendingChange={onPendingChange}/>)
  await screen.findByText('Sent invitations · 1')
  expect(screen.getAllByRole('heading',{level:3}).filter(h=>h.textContent?.includes(' · 1')).map(h=>h.textContent)).toEqual(['Received invitations · 1','My family · 1','Sent invitations · 1'])
  await waitFor(() => expect(onPendingChange).toHaveBeenLastCalledWith(1))
  await click('Invite family')
  fireEvent.change(screen.getByLabelText(/Family member’s email/),{target:{value:'st@ex'}})
  await waitFor(()=>expect(client.searchFamily).toHaveBeenCalledWith('st@ex',expect.any(AbortSignal)))
})

it('refreshes after returning without discarding an open invitation',async()=>{
  const {client}=setup()
  client.listFamilyLinks.mockResolvedValue({items:[]})
  render(<FamilyLinks client={client}/>)
  await click('Invite family')
  const input=screen.getByLabelText(/Family member’s email/)
  fireEvent.change(input,{target:{value:'draft'}})
  fireEvent(window,new Event('pageshow'))
  expect(input).toHaveValue('draft')
  expect(client.listFamilyLinks).toHaveBeenCalledTimes(1)
})

it('explains how to stop help for only the annual event before unlinking family', async () => {
  const {client,contacts} = setup()
  render(<FamilyLinks client={client} contacts={contacts}/>)
  const row = await screen.findByRole('region',{name:'Second'})
  await userEvent.click(within(row).getByRole('button',{name:/Manage/}))
  expect(screen.getByText(/A family link alone does not authorize/)).toBeVisible()
  await click('Unlink')
  expect(screen.getByRole('alertdialog')).toHaveTextContent(/choose Stop helping under Registration for this event/)
  expect(client.changeFamilyLink).not.toHaveBeenCalled()
  expect(contacts.set).not.toHaveBeenCalled()
})
