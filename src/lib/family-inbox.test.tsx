import { webcrypto } from 'node:crypto'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import App from '../App'
import { AuthProvider, type AuthApi } from '../auth/auth-context'
import { LocaleProvider } from '../i18n/locale-context'
import { MemberDetailsClient, MemberSubjectClient, MemberSectionClient } from './member-details'
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FamilyLinks } from '../pages/FamilyLinks'
import { FamilyInbox, useFamilyInbox } from './family-inbox'

function client() {
  return {
    listFamilyLinks: vi.fn().mockResolvedValue({items:[]}), changeFamilyLink: vi.fn(),
    searchFamily: vi.fn(), listMyFamilyRequests: vi.fn(), submitFamilyRequest: vi.fn(),
    listFamilyRequests: vi.fn(), reviewFamilyRequest: vi.fn(),
  }
}
const invite = (linkId: string, lifetime=600_000) => ({
  linkId, state:'confirm', displayName:'Example', expiresAt:new Date(Date.now()+lifetime).toISOString(),
})
const tick = async (ms=0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }

beforeEach(() => { vi.useFakeTimers({toFake:['Date','setInterval','clearInterval','setTimeout','clearTimeout']}) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('counts active incoming IDs, then announces only new IDs, even for a replacement at equal count', async () => {
  const api = client()
  api.listFamilyLinks.mockResolvedValueOnce({items:[invite('a'), invite('a'), invite('expired',-1), {...invite('sent'),state:'waiting'}]})
    .mockRejectedValueOnce({status:503}).mockResolvedValue({items:[invite('b')]})
  const {result} = renderHook(()=>useFamilyInbox('one', api, false))
  await tick()
  expect(result.current.count).toBe(1)
  expect(result.current.notify).toBe(false)
  await tick(59_999)
  expect(api.listFamilyLinks).toHaveBeenCalledOnce()
  await tick(1)
  expect(result.current.count).toBe(1)
  await tick(60_000)
  expect(result.current.notify).toBe(true)
  act(()=>result.current.dismiss())
  await tick(60_000)
  expect(result.current.notify).toBe(false)
  api.listFamilyLinks.mockResolvedValue({items:[invite('a',1000)]})
  await tick(0)
  fireEvent(window,new Event('focus'))
  await tick()
  expect(result.current.notify).toBe(false)
  await tick(1001)
  expect(result.current.count).toBe(0)
})

it('keeps the baseline through foreground rechecks but drops old requests on account changes', async () => {
  const api = client()
  const hidden = vi.spyOn(document,'hidden','get').mockReturnValue(false)
  const {result,rerender} = renderHook(({owner,enabled})=>useFamilyInbox(owner, enabled ? api : undefined, false),
    {initialProps:{owner:'one',enabled:true}})
  await tick()
  hidden.mockReturnValue(true)
  fireEvent(document,new Event('visibilitychange'))
  await tick(120_000)
  expect(api.listFamilyLinks).toHaveBeenCalledOnce()
  rerender({owner:'one',enabled:false})
  hidden.mockReturnValue(false)
  api.listFamilyLinks.mockResolvedValue({items:[invite('a')]})
  rerender({owner:'one',enabled:true})
  await tick()
  expect(result.current.notify).toBe(true)
  api.listFamilyLinks.mockReturnValueOnce(new Promise(()=>{}))
  fireEvent(window,new Event('pageshow'))
  const signal = api.listFamilyLinks.mock.lastCall![0]
  rerender({owner:'two',enabled:true})
  expect(signal.aborted).toBe(true)
  expect(result.current.count).toBe(0)
  await tick()
  expect(result.current.count).toBe(1)
  expect(result.current.notify).toBe(false)
  api.listFamilyLinks.mockRejectedValueOnce({status:401})
  await tick(60_000)
  expect(result.current.count).toBe(0)
})

function Card({api}: {api:ReturnType<typeof client>}) {
  const inbox = useFamilyInbox('owner',api,true)
  return <FamilyInbox.Provider value={inbox}>
    <div data-testid="badge">{inbox.count}</div>
    {inbox.notify && <button onClick={inbox.openCard}>Review now</button>}
    <FamilyLinks client={api}/>
  </FamilyInbox.Provider>
}

it('recovers after the initial failure, defers dialog reads, rechecks on review and clears access failures',async()=>{
  const api=client()
  api.listFamilyLinks.mockRejectedValueOnce({status:503})
  render(<Card api={api}/>)
  await tick()
  expect(screen.getByRole('alert')).toBeVisible()
  await tick(15_000)
  fireEvent.click(screen.getByText('Invite family'))
  const field=screen.getByLabelText(/Family member’s email/)
  fireEvent.change(field,{target:{value:'Draft'}})
  api.listFamilyLinks.mockResolvedValue({items:[invite('a')]})
  await tick(15_000)
  expect(api.listFamilyLinks).toHaveBeenCalledTimes(2)
  expect(field).toHaveValue('Draft')
  fireEvent.click(screen.getByLabelText('Cancel'))
  await tick(500)
  expect(screen.getByTestId('badge')).toHaveTextContent('1')
  api.listFamilyLinks.mockRejectedValueOnce({status:503})
  await tick(15_000)
  expect(screen.getByText('Example',{selector:'bdi'})).toBeVisible()
  expect(screen.getByText(/Cannot load family links/)).toBeVisible()
  expect(screen.getByTestId('badge')).toHaveTextContent('1')
  api.listFamilyLinks.mockRejectedValueOnce({status:403})
  fireEvent.click(screen.getByText('Review now'))
  await tick()
  expect(screen.queryByText('Example')).toBeNull()
  expect(screen.getByTestId('badge')).toHaveTextContent('0')
  expect(api.changeFamilyLink).not.toHaveBeenCalled()
})

it('reloads after an expired selection without sending another invitation',async()=>{
  const api=client()
  api.listFamilyLinks.mockResolvedValue({items:[],discoverable:true})
  api.searchFamily.mockResolvedValue([{nickname:'Sample',maskedEmail:'a***@e***',token:'choice'}])
  api.changeFamilyLink.mockRejectedValueOnce({status:409})
  render(<Card api={api}/>)
  await tick()
  fireEvent.click(screen.getByText('Invite family'))
  fireEvent.change(screen.getByLabelText(/Family member’s email/),{target:{value:'Sample'}})
  await tick(400)
  fireEvent.click(screen.getByText('Sample'))
  fireEvent.click(screen.getByText('Send invitation'))
  await tick(500)
  expect(screen.getByText(/search again/i)).toBeVisible()
  expect(screen.getByText('Invite family')).toBeVisible()
  expect(api.listFamilyLinks).toHaveBeenCalledTimes(2)
  expect(api.changeFamilyLink).toHaveBeenCalledOnce()
})

it('recovers a stalled response with reads only, never replaying the write',async()=>{
  const api=client()
  api.listFamilyLinks.mockResolvedValueOnce({items:[invite('a')]})
  api.changeFamilyLink.mockReturnValue(new Promise(()=>{}))
  render(<Card api={api}/>)
  await tick()
  fireEvent.click(screen.getByText('Accept'))
  await tick()
  fireEvent.click(screen.getByText('Confirm link'))
  await tick()
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent(window,new Event('focus'))
  await tick(15_000)
  expect(api.listFamilyLinks).toHaveBeenCalledTimes(1)
  expect(api.changeFamilyLink).toHaveBeenCalledOnce()
  await tick(30_001)
  expect(api.changeFamilyLink).toHaveBeenCalledOnce()
  expect(api.changeFamilyLink.mock.calls[0][1].aborted).toBe(true)
  expect(screen.getByTestId('badge')).toHaveTextContent('0')
  expect(screen.getByText('Invite family')).toBeVisible()
})

function memberApp(pathname = '/profile/member-details') {
  vi.stubGlobal('crypto', webcrypto)
  const family=client()
  const api: AuthApi = {
    family, login: async()=>({access_token:'test'}), refreshAccessToken: async()=>'test', logout: async()=>({}),
    me: async()=>({id:crypto.randomUUID(),email:'synthetic@example.invalid'}),
    getAuthCapabilities: async()=>({providers:[],registrationEnabled:false,memberDetailsEnabled:true,
      familyLinksEnabled:true,memberProfileSelfEnabled:true}),
    memberTransportFetch: vi.fn().mockImplementation(async()=>new Response(null,{status:200})),
  }
  const operations = {getMyAccess:vi.fn().mockResolvedValue({memberDetailsEligible:true,responsibilities:[]})}
  const session = 'b'.repeat(64)
  vi.spyOn(MemberDetailsClient.prototype,'binding','get').mockReturnValue(session)
  vi.spyOn(MemberDetailsClient.prototype,'load').mockResolvedValue({details:null,etag:null})
  vi.spyOn(MemberSubjectClient.prototype,'binding','get').mockReturnValue(session)
  vi.spyOn(MemberSubjectClient.prototype,'subjects').mockResolvedValue([{kind:'self',subjectId:crypto.randomUUID()}])
  vi.spyOn(MemberSectionClient.prototype,'read').mockResolvedValue({values:{},etag:null})
  const registrationEvent = crypto.randomUUID()
  const router = createMemoryRouter([{path:'*',element:
    <LocaleProvider><AuthProvider api={api} operationsApi={operations as never}><App/></AuthProvider></LocaleProvider>
  }],{initialEntries:[{pathname,state:{registrationEvent}}]})
  const confirm = vi.spyOn(window,'confirm').mockReturnValue(false)
  render(<RouterProvider router={router}/>)
  return {router, family, registrationEvent, confirm}
}

it('keeps the reminder until a delayed member card can handle the review', async () => {
  const {router, family} = memberApp('/profile')
  await tick()
  family.listFamilyLinks.mockResolvedValue({items:[invite('a')]})
  await tick(60_000)
  expect(screen.getByText('View family')).toBeVisible()
  let finish!: () => void
  vi.mocked(MemberDetailsClient.prototype.load).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({details:null,etag:null})
  }))
  await act(async () => { await router.navigate('/profile/member-details') })
  expect(document.getElementById('family')).toBeNull()
  expect(screen.queryByText('View family')).toBeNull()
  finish()
  await tick()
  const card = document.getElementById('family')!
  const scroll = card.scrollIntoView = vi.fn()
  fireEvent.click(screen.getByText('View family'))
  await tick()
  expect(scroll).toHaveBeenCalledOnce()
  expect(card).toHaveFocus()
  expect(screen.queryByText('View family')).toBeNull()
})

it('reviews an invitation without navigating away from a draft or exposing a legacy event link',async()=>{
  const {router, family, registrationEvent, confirm} = memberApp()
  await tick()
  fireEvent.change(screen.getByLabelText('Family name'),{target:{value:'Draft'}})
  const card = document.getElementById('family')!
  const scroll = card.scrollIntoView = vi.fn()
  const initialLocation = router.state.location
  for (const name of ['passport','family','personal']) {
    const target = document.getElementById(name)!
    const jump = target.scrollIntoView = vi.fn()
    fireEvent.click(document.querySelector('.member-jumps a[href="#'+name+'"]')!)
    expect(jump).toHaveBeenCalledOnce()
    expect(router.state.location).toBe(initialLocation)
  }
  card.scrollIntoView = scroll
  expect(family.listFamilyLinks).toHaveBeenCalledTimes(1)
  family.listFamilyLinks.mockResolvedValue({items:[invite('a')]})
  await tick(15_000)
  expect(family.listFamilyLinks).toHaveBeenCalledTimes(2)
  expect(document.querySelector('.family-inbox-count')).toHaveTextContent('1')
  expect(document.querySelector('.member-jumps .status-pill')).toHaveTextContent('1')
  fireEvent.click(screen.getByText('View family'))
  await tick()
  expect(scroll).toHaveBeenCalledOnce()
  expect(card).toHaveFocus()
  expect(confirm).not.toHaveBeenCalled()
  expect(screen.getByLabelText('Family name')).toHaveValue('Draft')
  expect(router.state.location).toBe(initialLocation)
  expect(router.state.location.state.registrationEvent).toBe(registrationEvent)
  expect(document.querySelector('a[href^="/registrations"]')).toBeNull()
  expect(family.listFamilyLinks).toHaveBeenCalledTimes(3)
  expect(screen.queryByText('View family')).toBeNull()
})
