import { MemoryRouter, useLocation } from 'react-router-dom'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { RegistrationFormPilot } from './RegistrationFormPilot'

const { subjects, sameSession, reviewRegistration,authorizeAnnual } = vi.hoisted(() => ({ authorizeAnnual:vi.fn(), subjects: vi.fn(), sameSession: vi.fn(), reviewRegistration: vi.fn() }))
vi.mock('../lib/member-details', async importOriginal => ({ ...await importOriginal<typeof import('../lib/member-details')>(), MemberSubjectClient: class { binding="session"; registrationSubjects = subjects; subjects = subjects; sameSession = sameSession; reviewRegistration = reviewRegistration;authorizeAnnual=authorizeAnnual } }))

const eventId = crypto.randomUUID()
const eventVersion = crypto.randomUUID()
const programRevision = crypto.randomUUID()
const surfaceRevision = crypto.randomUUID()
const self = crypto.randomUUID()
const child = crypto.randomUUID()
const choice = crypto.randomUUID()
const question = crypto.randomUUID()
const note = crypto.randomUUID()
const endsAt = '2099-01-01T00:00:00Z'
const event = { eventId, eventVersion, programRevision, surfaceRevision, endsAt, visibleUntil: endsAt, submissionEnabled: false,
  form: { ID: crypto.randomUUID(), Pages: [
    { ID: crypto.randomUUID(), Title: 'Sample event', Questions: [
      { ID: question, Label: 'Meals', Kind: 'single' as const, Options: [{ ID: choice, Label: 'Yes' }] },
    ] },
    { ID: crypto.randomUUID(), Title: 'Details', Questions: [
      { ID: note, Label: 'Note', Kind: 'short' as const, Required: true, Individual: true, When: [{ Parent: question, Option: choice }] },
    ] },
  ] } }
const client = { listRegistrationForms: vi.fn(), reviewRegistrationForm: vi.fn(), submitMyRegistration: vi.fn() }
const review = { state: 'pending', late: false, full: false, submissionEnabled: false }
beforeEach(() => {
  vi.resetAllMocks()
  subjects.mockResolvedValue([{ subjectId: self, kind: 'self' }, { subjectId: child, kind: 'child' }])
  sameSession.mockResolvedValue(true)
  client.listRegistrationForms.mockResolvedValue({ rows: [event] })
  client.reviewRegistrationForm.mockResolvedValue(review)
})

async function click(text: string | RegExp) {
  fireEvent.click(await screen.findByRole('button', { name: text }))
}

async function start(intake = false, allowTestSubmission = false) {
  render(<RegistrationFormPilot owner="verified" send={vi.fn()} client={client} intake={intake} testSubmit={allowTestSubmission ? client.submitMyRegistration : undefined} />)
  await click('Try a form')
  expect(client.listRegistrationForms).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Authenticator code'), { target: { value: '123456' } })
  await click('Verify and choose person')
  fireEvent.click(await screen.findByLabelText(/Child/))
  fireEvent.click(screen.getByLabelText('Myself'))
  await click('Find events')
  await click(/Sample event/)
}

it('reviews the exact selected scope without submitting or persisting a draft', async () => {
  await start()
  expect(subjects).toHaveBeenCalledWith('123456', expect.any(AbortSignal))
  expect(client.listRegistrationForms).toHaveBeenCalledWith({ subjects: [self, child] }, expect.any(AbortSignal))
  fireEvent.click(screen.getByLabelText('Yes'))
  await click('Next page')
  await click('Review answers')
  expect(client.reviewRegistrationForm).not.toHaveBeenCalled()
  const [first, second] = screen.getAllByRole('textbox')
  fireEvent.change(first, { target: { value: 'one' } })
  fireEvent.change(second, { target: { value: 'two' } })
  await click('Review answers')
  expect(await screen.findByText('Preview only. No application has been sent.')).toBeVisible()
  expect(client.reviewRegistrationForm).toHaveBeenCalledWith(eventId, {
    eventVersion, programRevision, surfaceRevision, subjects: [self, child],
    common: [{ question, values: [choice] }], people: [[{ question: note, values: ['one'] }], [{ question: note, values: ['two'] }]],
  }, expect.any(AbortSignal))
  expect(screen.queryByText('Submit request')).toBeNull()
  expect(client.submitMyRegistration).not.toHaveBeenCalled()
  expect(JSON.stringify(localStorage)).not.toContain('two')
  act(() => window.dispatchEvent(new Event('pagehide')))
  expect(screen.queryByText('two')).toBeNull()
})

it('does not send if the service returns true while intake is closed', async () => {
  client.listRegistrationForms.mockResolvedValue({ rows: [{ ...event, submissionEnabled: true }] })
  client.reviewRegistrationForm.mockResolvedValue({ ...review, submissionEnabled: true })
  await start()
  await click('Review answers')
  expect(await screen.findByText('Preview only. No application has been sent.')).toBeVisible()
  expect(screen.queryByText('Submit request')).toBeNull()
  expect(client.submitMyRegistration).not.toHaveBeenCalled()
})

it('stops before sending answers if the login binding has changed', async () => {
  await start()
  sameSession.mockResolvedValue(false)
  await click('Review answers')
  await waitFor(() => expect(screen.queryByText('Meals')).toBeNull())
  expect(client.reviewRegistrationForm).not.toHaveBeenCalled()
})

it('discards stale versions and never replays a review', async () => {
  client.reviewRegistrationForm.mockRejectedValue({ status: 409 })
  await start()
  await click('Review answers')
  expect(await screen.findByRole('alert')).toHaveTextContent('Registration changed')
  expect(client.reviewRegistrationForm).toHaveBeenCalledOnce()
  expect(screen.queryByText('Meals')).toBeNull()
})

it('locates a server field issue and preserves the chosen answer', async () => {
  client.reviewRegistrationForm.mockRejectedValue({ status: 422, person: -1, question })
  await start()
  fireEvent.click(screen.getByLabelText('Yes'))
  await click('Next page')
  for (const input of screen.getAllByRole('textbox')) fireEvent.change(input, { target: { value: 'sample' } })
  await click('Review answers')
  expect(await screen.findByText('Check this answer.')).toBeVisible()
  expect(screen.getByLabelText('Yes')).toBeChecked()
  await waitFor(() => expect(screen.getByLabelText('Yes')).toHaveFocus())
})

it('keeps submission closed even if all server flags turn true', async () => {
  client.listRegistrationForms.mockResolvedValue({ rows: [{ ...event, submissionEnabled: true }] })
  client.reviewRegistrationForm.mockResolvedValue({ ...review, submissionEnabled: true })
  await start(true)
  await click('Review answers')
  expect(await screen.findByText('Preview only. No application has been sent.')).toBeVisible()
  expect(screen.queryByText('Submit request')).toBeNull()
})

it('submits only with an injected test capability and never replays an uncertain result', async () => {
  client.listRegistrationForms.mockResolvedValue({ rows: [{ ...event, submissionEnabled: true }] })
  client.reviewRegistrationForm.mockResolvedValue({ ...review, submissionEnabled: true })
  client.submitMyRegistration.mockRejectedValue(new Error())
  await start(true, true)
  await click('Review answers')
  expect(client.submitMyRegistration).not.toHaveBeenCalled()
  await click('Submit request')
  expect(await screen.findByRole('alert')).toHaveTextContent('Result unknown')
  expect(client.submitMyRegistration).toHaveBeenCalledExactlyOnceWith(eventId, {
    eventVersion, operationId: expect.any(String), subjects: [self, child],
    application: { programRevision, surfaceRevision, common: [], people: [[], []] },
  }, expect.any(AbortSignal))
  expect(screen.queryByText('Submit request')).toBeNull()
})

it('limits the complete UTF-8 JSON request, preserving three long answers for correction', async () => {
  const elder = crypto.randomUUID()
  subjects.mockResolvedValue([{ subjectId: self, kind: 'self' }, { subjectId: child, kind: 'child' }, { subjectId: elder, kind: 'elder' }])
  const form = { ID: crypto.randomUUID(), Pages: [{ ID: crypto.randomUUID(), Title: 'Sample event',
    Questions: [{ ID: note, Label: 'Note', Kind: 'long', Individual: true }] }] }
  client.listRegistrationForms.mockResolvedValue({ rows: [{ ...event, form }] })
  render(<RegistrationFormPilot owner="verified" send={vi.fn()} client={client} intake={false} />)
  await click('Try a form')
  fireEvent.change(screen.getByLabelText('Authenticator code'), { target: { value: '123456' } })
  await click('Verify and choose person')
  for (const box of await screen.findAllByRole('checkbox')) fireEvent.click(box)
  await click('Find events')
  await click(/Sample event/)
  const inputs = screen.getAllByRole('textbox')
  const answer = '測'.repeat(8000)
  for (const field of inputs) fireEvent.change(field, { target: { value: answer } })
  await click('Review answers')
  expect(await screen.findByRole('alert')).toHaveTextContent('64 KiB')
  expect(client.reviewRegistrationForm).not.toHaveBeenCalled()
  expect(inputs[0]).toHaveValue(answer)
  fireEvent.change(inputs[2], { target: { value: 'shorter' } })
  await click('Review answers')
  expect(await screen.findByText('Preview only. No application has been sent.')).toBeVisible()
  expect(client.reviewRegistrationForm).toHaveBeenCalledOnce()
})

it('explains a server 413 and allows editing instead of suggesting retry', async () => {
  client.reviewRegistrationForm.mockRejectedValue({ status: 413 })
  await start()
  await click('Review answers')
  expect(await screen.findByRole('alert')).toHaveTextContent('Shorten')
  expect(screen.getByLabelText('Yes')).toBeVisible()
  expect(client.reviewRegistrationForm).toHaveBeenCalledOnce()
})

const memberForm = { ...event, form: { ...event.form, Pages: [
  { ...event.form.Pages[0], Questions: [
    ...event.form.Pages[0].Questions,
    { ID: crypto.randomUUID(), Label: 'Participant', Kind:'member' as const, Individual:true, Field:'name', Required:true },
    { ID: crypto.randomUUID(), Label: 'Contact', Kind:'member' as const, Individual:true, Field:'phone' },
    { ID: crypto.randomUUID(), Label: 'Contact again', Kind:'member' as const, Individual:true, Field:'phone' },
    { ID: crypto.randomUUID(), Label: 'DOB', Kind:'member' as const, Individual:true, Field:'birthday', Required:true, When:[{Parent:question,Option:choice}] },
    { ID: crypto.randomUUID(), Label: 'Country', Kind:'member' as const, Individual:true, Field:'nationality', Required:true },
  ] },
] } }
const agreeText = 'I agree to check these fields only for this event preview.'
const verifyText = 'Verify and fill in my details'
async function findSelf(row: unknown = memberForm) {
  client.listRegistrationForms.mockResolvedValue({rows:[row]})
  subjects.mockResolvedValue([{subjectId:self,kind:'self'}])
  const view = render(<RegistrationFormPilot owner="verified" send={vi.fn()} client={client} intake={false} selfService hasAuthenticator />)
  await click('Try a form')
  expect(screen.queryByLabelText('Authenticator code')).toBeNull()
  await click('Find events')
  return view
}
async function authorize(available=['name','nationality'], lifetime=90000) {
  reviewRegistration.mockResolvedValue({available, values:Object.fromEntries(available.map(k=>[k,'Sample '+k])), remainingMs:() => lifetime})
  fireEvent.click(screen.getByLabelText(agreeText))
  fireEvent.change(screen.getByLabelText('Authenticator code'), {target:{value:'120002'}})
  await click(verifyText)
  await screen.findByText(/Participant · Required/)
}

it('requires agreement on all member fields and sends no member answers to Operations', async () => {
  await findSelf()
  await click(/Sample event/)
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Birth date','Name','Nationality','Mobile number'])
  expect(screen.getByRole('button',{ name:verifyText })).toBeDisabled()
  expect(screen.queryByLabelText('Authenticator code')).toBeNull()
  expect(reviewRegistration).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText(agreeText))
  fireEvent.change(screen.getByLabelText('Authenticator code'), {target:{value:'120002'}})
  fireEvent.click(screen.getByLabelText(agreeText))
  expect(reviewRegistration).not.toHaveBeenCalled()
  await authorize()
  expect(reviewRegistration).toHaveBeenCalledExactlyOnceWith({subjectId:self,eventId,eventVersion,programRevision,surfaceRevision},
    ['birthday','name','nationality','phone'],'120002',expect.any(AbortSignal))
  expect(screen.getByText('Name · Sample name')).toBeVisible()
  expect(screen.queryByText(/DOB ·/)).toBeNull()
  expect(screen.getAllByRole('link',{name:'Complete my member details'})[0]).toHaveAttribute('href','/profile/member-details')
  expect(screen.queryByRole('textbox')).toBeNull()
  await click('Review answers')
  await screen.findByText('Preview only. No application has been sent.')
  expect(client.reviewRegistrationForm).toHaveBeenCalledExactlyOnceWith(eventId,{
    eventVersion,programRevision,surfaceRevision,subjects:[self],common:[],people:[[]],
  },expect.any(AbortSignal))
  expect(client.submitMyRegistration).not.toHaveBeenCalled()
  await click('Edit answers')
  fireEvent.click(screen.getByLabelText('Yes'))
  await click('Review answers')
  expect(await screen.findByRole('alert')).toHaveTextContent('Birth date · Missing')
  expect(client.reviewRegistrationForm).toHaveBeenCalledOnce()
})

it('requires a new grant after leaving the event or changing session', async () => {
  await findSelf()
  await click(/Sample event/)
  await authorize()
  await click('Back')
  await click(/Sample event/)
  expect(screen.getByLabelText(agreeText)).not.toBeChecked()
  sameSession.mockResolvedValue(false)
  fireEvent.click(screen.getByLabelText(agreeText))
  fireEvent.change(screen.getByLabelText('Authenticator code'), {target:{value:'120003'}})
  await click(verifyText)
  await screen.findByRole('alert')
  expect(reviewRegistration).toHaveBeenCalledOnce()
  expect(client.reviewRegistrationForm).not.toHaveBeenCalled()
})

it('drops the review at expiry without sending a second request', async () => {
  await findSelf()
  await click(/Sample event/)
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
  try {
    reviewRegistration.mockResolvedValue({available:['name','nationality'], values:{name:'Sample name',nationality:'Sample nationality'}, remainingMs:() => 90000})
    fireEvent.click(screen.getByLabelText(agreeText))
    fireEvent.change(screen.getByLabelText('Authenticator code'), {target:{value:'120002'}})
    await act(async () => { fireEvent.click(screen.getByRole('button',{name:verifyText})) })
    await act(async () => { fireEvent.click(screen.getByRole('button',{name:'Review answers'})) })
    expect(screen.getByText('Preview only. No application has been sent.')).toBeVisible()
    act(() => { vi.advanceTimersByTime(90000) })
    expect(screen.getByText(/check expired/)).toBeVisible()
  } finally { vi.useRealTimers() }
  expect(screen.queryByText(/Name · Sample name/)).toBeNull()
  expect(screen.getByLabelText(agreeText)).not.toBeChecked()
  expect(client.reviewRegistrationForm).toHaveBeenCalledOnce()
})

it('ignores unknown field names and requests no grants', async () => {
  const page = memberForm.form.Pages[0]
  await findSelf({...memberForm,form:{...memberForm.form,Pages:[{...page,Questions:[
    {ID:crypto.randomUUID(),Kind:'member' as const,Individual:true,Field:'passportNumber',Label:'Unknown'},
  ]}]}})
  expect(await screen.findByText('No forms available for this group.')).toBeVisible()
  expect(reviewRegistration).not.toHaveBeenCalled()
})


it('clears profile availability when leaving the page', async () => {
  await findSelf()
  await click(/Sample event/)
  await authorize()
  act(() => window.dispatchEvent(new Event('pagehide')))
  expect(screen.queryByText(/Name · Sample name/)).toBeNull()
  await click('Try a form')
  expect(screen.queryByLabelText('Authenticator code')).toBeNull()
  expect(client.reviewRegistrationForm).not.toHaveBeenCalled()
})

it('rejects a pilot family response in self mode', async () => {
  render(<RegistrationFormPilot owner="verified" send={vi.fn()} client={client} intake={false} selfService hasAuthenticator />)
  await click('Try a form')
  await click('Find events')
  expect(await screen.findByRole('alert')).toHaveTextContent('Access denied')
  expect(client.listRegistrationForms).not.toHaveBeenCalled()
  expect(reviewRegistration).not.toHaveBeenCalled()
})

it('discards a preview with an unexpected submission capability', async () => {
  client.reviewRegistrationForm.mockResolvedValue({...review,submissionEnabled:true})
  await findSelf()
  await click(/Sample event/)
  await authorize()
  await click('Review answers')
  expect(await screen.findByRole('alert')).toHaveTextContent('Registration changed')
  expect(screen.queryByText('Submit request')).toBeNull()
  expect(client.submitMyRegistration).not.toHaveBeenCalled()
})

function pending<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(complete => { resolve = complete })
  return { promise, resolve }
}

function switchScreen() {
  const hidden = vi.spyOn(document, 'hidden', 'get')
  return {
    change(value: boolean) {
      hidden.mockReturnValue(value)
      fireEvent(document, new Event('visibilitychange'))
    },
    restore: () => hidden.mockRestore(),
  }
}

it('masks only a pending self code and rechecks the session before showing consent', async () => {
  await findSelf()
  await click(/Sample event/)
  fireEvent.click(screen.getByLabelText(agreeText))
  fireEvent.change(screen.getByLabelText('Authenticator code'), {target:{value:'123'}})
  const visibility = switchScreen()
  const check = pending<boolean>()
  try {
    visibility.change(true)
    expect(screen.queryByLabelText('Authenticator code')).toBeNull()
    expect(screen.queryByLabelText(agreeText)).toBeNull()
    sameSession.mockReturnValueOnce(check.promise)
    visibility.change(false)
    expect(screen.queryByLabelText(agreeText)).toBeNull()
    await act(async () => check.resolve(true))
    expect(screen.getByLabelText(agreeText)).toBeChecked()
    expect(screen.getByLabelText('Authenticator code')).toHaveValue('')
    expect(screen.getByRole('button', {name:verifyText})).toBeDisabled()
    expect(reviewRegistration).not.toHaveBeenCalled()
    expect(client.reviewRegistrationForm).not.toHaveBeenCalled()
    visibility.change(true)
    sameSession.mockResolvedValue(false)
    visibility.change(false)
    await screen.findByText('Try a form')
    expect(screen.queryByLabelText(agreeText)).toBeNull()
  } finally { visibility.restore() }
})

it.each(['timer','wall clock','pagehide'])('discards pending consent on %s', async reason => {
  await findSelf()
  await click(/Sample event/)
  fireEvent.click(screen.getByLabelText(agreeText))
  const visibility = switchScreen()
  vi.useFakeTimers()
  try {
    visibility.change(true)
    if (reason === 'timer') act(() => { vi.advanceTimersByTime(90_000) })
    else if (reason === 'wall clock') vi.setSystemTime(Date.now() + 90_001)
    else fireEvent(window, new Event('pagehide'))
    visibility.change(false)
    expect(screen.getByText('Try a form')).toBeVisible()
    expect(reviewRegistration).not.toHaveBeenCalled()
  } finally { vi.useRealTimers(); visibility.restore() }
})

it.each([false, true])('does not retain a form without a pending code, grant=%s', async granted => {
  await findSelf()
  await click(/Sample event/)
  if (granted) await authorize()
  const visibility = switchScreen()
  try {
    visibility.change(true)
    expect(screen.queryByText(/Name · Sample name/)).toBeNull()
    visibility.change(false)
    expect(screen.getByText('Try a form')).toBeVisible()
    expect(screen.queryByLabelText(agreeText)).toBeNull()
    expect(client.reviewRegistrationForm).not.toHaveBeenCalled()
  } finally { visibility.restore() }
})

it('aborts verification on hide and discards a late response', async () => {
  await findSelf()
  await click(/Sample event/)
  fireEvent.click(screen.getByLabelText(agreeText))
  fireEvent.change(screen.getByLabelText('Authenticator code'), {target:{value:'120002'}})
  const check = pending<unknown>()
  reviewRegistration.mockReturnValueOnce(check.promise)
  await click(verifyText)
  await waitFor(() => expect(reviewRegistration).toHaveBeenCalledOnce())
  const visibility = switchScreen()
  try {
    visibility.change(true)
    expect(reviewRegistration.mock.calls[0][3].aborted).toBe(true)
    await act(async () => check.resolve({available:['name'],remainingMs:() => 90000}))
    visibility.change(false)
    expect(screen.getByText('Try a form')).toBeVisible()
    expect(screen.queryByText(/Name · Sample name/)).toBeNull()
  } finally { visibility.restore() }
})


it('drops consent on an account switch while masked', async () => {
  const view = await findSelf()
  await click(/Sample event/)
  fireEvent.click(screen.getByLabelText(agreeText))
  fireEvent.change(screen.getByLabelText('Authenticator code'), {target:{value:'123'}})
  const visibility = switchScreen()
  try {
    visibility.change(true)
    view.rerender(<RegistrationFormPilot owner="other" send={vi.fn()} client={client} intake={false} selfService hasAuthenticator />)
    visibility.change(false)
    expect(screen.queryByLabelText(agreeText)).toBeNull()
    expect(screen.queryByLabelText('Authenticator code')).toBeNull()
    expect(reviewRegistration).not.toHaveBeenCalled()
    expect(client.listRegistrationForms).toHaveBeenCalledOnce()
  } finally { visibility.restore() }
})

it.each(['trial', 'live'] as const)('keeps the reviewed %s mode and sends no member values', async mode => {
  subjects.mockResolvedValue([{subjectId:self,kind:'self'}])
  reviewRegistration.mockResolvedValue({available:['name','nationality'], values:{name:'Sample name',nationality:'Sample nationality'}, remainingMs:() => 90000})
  const row = { ...memberForm, title: 'Annual', opensAt: endsAt, closesAt: endsAt, phase: 'scheduled' as const, layout: [], mode }
  const api = {
    query: vi.fn(), desk: vi.fn(), decide: vi.fn(), reset: vi.fn(),
    review: vi.fn().mockImplementation(async body => ({ operationId: body.operationId, mode, state: 'pending' })),
    submit: vi.fn().mockResolvedValue({ mode, state: 'pending' }),
  }
  const refresh = vi.fn()
  render(<RegistrationFormPilot owner="verified" send={vi.fn()} client={client} intake={false} selfService hasAuthenticator scheduled={{row, api, refresh, direct: true}} />)
  expect(screen.queryByText('Use my member details')).toBeNull()
  expect(reviewRegistration).not.toHaveBeenCalled()
  expect(api.submit).not.toHaveBeenCalled()
  fireEvent.click(await screen.findByLabelText('I agree to check these details for this event.'))
  fireEvent.change(screen.getByLabelText('Authenticator code'), {target:{value:'120002'}})
  await click(verifyText)
  await click('Review answers')
  expect(api.submit).not.toHaveBeenCalled()
  await click('Confirm and submit')
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(api.submit.mock.calls[0][0]).toEqual(api.review.mock.calls[0][0])
  expect(api.submit.mock.calls[0][0]).toEqual({eventId,eventVersion,mode,operationId:expect.any(String),subjects:[self],application:{programRevision,surfaceRevision,common:[],people:[[]]}})
  expect(client.submitMyRegistration).not.toHaveBeenCalled()
})

it('asks for missing required member details before collecting event answers', async () => {
  const mode = 'trial' as const
  subjects.mockResolvedValue([{subjectId:self,kind:'self'}])
  reviewRegistration.mockResolvedValue({available:['nationality'], values:{nationality:'Sample nationality'}, remainingMs:() => 90000})
  const row = { ...memberForm, title: 'Annual', opensAt: endsAt, closesAt: endsAt, phase: 'scheduled' as const, layout: [], mode }
  const api = {
    query: vi.fn(), desk: vi.fn(), decide: vi.fn(), reset: vi.fn(),
    review: vi.fn().mockImplementation(async body => ({ operationId: body.operationId, mode, state: 'pending' })),
    submit: vi.fn().mockResolvedValue({ mode, state: 'pending' }),
  }
  const refresh = vi.fn()
  render(<MemoryRouter><RegistrationFormPilot owner="verified" send={vi.fn()} client={client} intake={false} selfService hasAuthenticator scheduled={{row, api, refresh}} /></MemoryRouter>)
  await click('Use my member details')
  fireEvent.click(await screen.findByLabelText('I agree to check these details for this event.'))
  fireEvent.change(screen.getByLabelText('Authenticator code'), {target:{value:'120002'}})
  await click(verifyText)

  expect(await screen.findByRole('link')).toHaveAttribute('href', '/profile/member-details')
  expect(screen.queryByLabelText('Yes')).toBeNull()
  expect(screen.queryByText('Sample nationality')).toBeNull()
  expect(api.review).not.toHaveBeenCalled()
})

it('keeps the trial passport editor through expiry then requires fresh consent', async()=>{
  subjects.mockResolvedValue([{subjectId:self,kind:'self'}])
  reviewRegistration.mockResolvedValue({available:['name'],values:{name:'Synthetic'},remainingMs:()=>30000})
  const form = {ID:'3d487a41-0ad0-4264-84cc-634274037b16',Pages:[{ID:crypto.randomUUID(),Title:'Annual',Questions:[
    {ID:crypto.randomUUID(),Label:'Name',Kind:'member' as const,Field:'name',Individual:true,Required:true},
    {ID:'0b362ae9-b152-4a93-ba38-569d04ce0dd6',Label:'Ticket',Kind:'single' as const,Individual:true,Required:true,Options:[{ID:'b1d58d80-b1d7-4066-83e5-1f7d2d4d5500',Label:'Office'}]},
  ]}]}
  const row = {...event,form,title:'Annual',opensAt:endsAt,closesAt:endsAt,phase:'scheduled' as const,layout:[],mode:'trial' as const}
  const api = {query:vi.fn(),desk:vi.fn(),decide:vi.fn(),reset:vi.fn(),review:vi.fn(),submit:vi.fn()}
  render(<RegistrationFormPilot owner="verified" send={vi.fn()} client={client} intake={false} selfService hasAuthenticator scheduled={{row,api,refresh:vi.fn()}}/>)
  await click('Use my member details')
  const agree = 'I agree to check these details for this event.'
  fireEvent.click(await screen.findByLabelText(agree))
  fireEvent.change(screen.getByLabelText('Authenticator code'),{target:{value:'120002'}})
  vi.useFakeTimers()
  try {
    await act(async()=>{fireEvent.click(screen.getByRole('button',{name:verifyText}))})
    fireEvent.click(screen.getByLabelText('Office'))
    fireEvent.click(screen.getByRole('button',{name:'Passport details'}))
    fireEvent.change(screen.getByLabelText('Passport number'),{target:{value:'TEST'}})
    await act(async()=>vi.advanceTimersByTimeAsync(31000))
    expect(screen.getByLabelText('Passport number')).toHaveValue('TEST')
    for(const [index,value] of ['TEST','SAMPLE','TEST','2030-01-01'].entries()) fireEvent.change(document.querySelectorAll('input')[index],{target:{value}})
    fireEvent.click(screen.getByRole('button',{name:'Confirm passport details'}))
    expect(screen.getByLabelText(agree)).not.toBeChecked()
    expect(screen.queryByLabelText('Passport number')).toBeNull()
    expect(api.review).not.toHaveBeenCalled()
  } finally {vi.useRealTimers()}
})

it.each([false,true])('checks the receipt when an authorized write outlasts the preview (delayed %s)',async delayed=>{
  subjects.mockResolvedValue([{subjectId:self,kind:'self'}])
  const basicVersion=crypto.randomUUID(),additionalVersion=crypto.randomUUID()
  reviewRegistration.mockResolvedValue({available:['name','phone'],values:{name:'Synthetic',phone:'DEMO'},basicVersion,additionalVersion,remainingMs:()=>30000})
  const form = {ID:'3d487a41-0ad0-4264-84cc-634274037b16',Pages:[{ID:crypto.randomUUID(),Title:'Annual',Questions:[
    {ID:crypto.randomUUID(),Label:'Name',Kind:'member' as const,Field:'name',Individual:true,Required:true},
    {ID:crypto.randomUUID(),Label:'Phone',Kind:'member' as const,Field:'phone',Individual:true,Required:true},
    {ID:'0b362ae9-b152-4a93-ba38-569d04ce0dd6',Label:'Ticket',Kind:'single' as const,Individual:true,Required:true,Options:[{ID:'6559dfe3-5a43-4388-8f73-c40530c110af',Label:'Independent'}]},
  ]}]}
  const row={...event,form,annualConsent:true,title:'Annual',opensAt:endsAt,closesAt:endsAt,phase:'open' as const,layout:[],mode:'live' as const}
  const api={query:vi.fn(),desk:vi.fn(),decide:vi.fn(),reset:vi.fn(),review:vi.fn().mockImplementation(async body=>({operationId:body.operationId,mode:'live',state:'pending'})),submit:vi.fn().mockResolvedValue({mode:'live',state:'pending'})}
  const refresh=vi.fn()
  if(delayed)api.submit.mockImplementation(()=>new Promise(()=>{}))
  render(<RegistrationFormPilot owner="verified" send={vi.fn()} client={client} intake={false} selfService hasAuthenticator scheduled={{row,api,refresh}}/>)
  await click('Use my member details')
  fireEvent.click(await screen.findByLabelText('I agree to check these details for this event.'))
  fireEvent.change(screen.getByLabelText('Authenticator code'),{target:{value:'120002'}})
  vi.useFakeTimers()
  try {
    await act(async()=>{fireEvent.click(screen.getByRole('button',{name:verifyText}))})
  fireEvent.click(screen.getByLabelText('Independent'))
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Review answers'}))})
  expect(screen.getByRole('button',{name:'Confirm and submit'})).toBeDisabled()
  expect(screen.queryByText('Passport details')).toBeNull()
  fireEvent.click(screen.getByLabelText(/I agree to share/))
  fireEvent.change(screen.getByLabelText('Authenticator code'),{target:{value:'120003'}})
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Confirm and submit'}))})
  expect(api.submit).toHaveBeenCalledOnce()
  if(delayed){
    await act(async()=>vi.advanceTimersByTimeAsync(31000))
    expect(refresh).toHaveBeenCalledOnce()
    expect(screen.getByText(/Result unknown/)).toBeVisible()
    expect(api.submit).toHaveBeenCalledOnce()
  }
  expect(authorizeAnnual).toHaveBeenCalledWith(api.review.mock.calls[0][0],'independent',basicVersion,additionalVersion,undefined,'120003',expect.any(AbortSignal),[],undefined)
  expect(JSON.stringify(api.submit.mock.calls)).not.toMatch(/120003|Synthetic|DEMO/)
  expect(authorizeAnnual.mock.invocationCallOrder[0]).toBeLessThan(api.submit.mock.invocationCallOrder[0])
  } finally {vi.useRealTimers()}
})

it('keeps selected dependent answers and consent separate from the owner',async()=>{
  subjects.mockResolvedValue([{subjectId:self,kind:'self'}])
  const basicVersion=crypto.randomUUID(),additionalVersion=crypto.randomUUID()
  const child={subjectId:crypto.randomUUID(),kind:'child',name:'Family Guest',basicVersion:crypto.randomUUID(),additionalVersion:crypto.randomUUID()}
  reviewRegistration.mockResolvedValue({dependents:[child],available:['name','phone'],values:{name:'Synthetic',phone:'DEMO'},basicVersion,additionalVersion,remainingMs:()=>30000})
  const form = {ID:'3d487a41-0ad0-4264-84cc-634274037b16',Pages:[{ID:crypto.randomUUID(),Title:'Annual',Questions:[
    {ID:crypto.randomUUID(),Label:'Name',Kind:'member' as const,Field:'name',Individual:true,Required:true},
    {ID:crypto.randomUUID(),Label:'Phone',Kind:'member' as const,Field:'phone',Individual:true,Required:true},
    {ID:'0b362ae9-b152-4a93-ba38-569d04ce0dd6',Label:'Ticket',Kind:'single' as const,Individual:true,Required:true,Options:[{ID:'6559dfe3-5a43-4388-8f73-c40530c110af',Label:'Independent'}]},
  ]}]}
  const row={...event,form,annualConsent:true,title:'Annual',opensAt:endsAt,closesAt:endsAt,phase:'open' as const,layout:[],mode:'live' as const}
  const api={query:vi.fn(),desk:vi.fn(),decide:vi.fn(),reset:vi.fn(),review:vi.fn().mockImplementation(async body=>({operationId:body.operationId,mode:'live',state:'pending'})),submit:vi.fn().mockResolvedValue({mode:'live',state:'pending'})}
  render(<RegistrationFormPilot owner="verified" send={vi.fn()} client={client} intake={false} selfService hasAuthenticator scheduled={{row,api,refresh:vi.fn()}}/>)
  await click('Use my member details')
  fireEvent.click(await screen.findByLabelText(/Show children/))
  fireEvent.click(await screen.findByLabelText('I agree to check these details for this event.'))
  fireEvent.change(screen.getByLabelText('Authenticator code'),{target:{value:'120002'}})
  await click(verifyText)
  fireEvent.click(await screen.findByLabelText(/Family Guest/))
  expect(screen.getAllByLabelText('Independent')).toHaveLength(2)
  for(const item of screen.getAllByLabelText('Independent'))fireEvent.click(item)
  fireEvent.click(screen.getByLabelText(/Family Guest/))
  expect(screen.getByLabelText('Independent')).toBeChecked()
  fireEvent.click(screen.getByLabelText(/Family Guest/))
  expect(screen.getAllByLabelText('Independent')[1]).not.toBeChecked()
  fireEvent.click(screen.getAllByLabelText('Independent')[1])
  await click('Review answers')
  expect(await screen.findByRole('button',{name:'Confirm and submit'})).toBeDisabled()
  expect(screen.queryByText('Passport details')).toBeNull()
  fireEvent.click(screen.getByLabelText(/I agree to share/))
  fireEvent.change(screen.getByLabelText('Authenticator code'),{target:{value:'120003'}})
  await click('Confirm and submit')
  await waitFor(()=>expect(api.submit).toHaveBeenCalledOnce())
  expect(api.review).not.toHaveBeenCalled()
  expect(api.submit.mock.calls[0][0].subjects).toEqual([self,child.subjectId])
  expect(authorizeAnnual).toHaveBeenCalledWith(api.submit.mock.calls[0][0],'independent',basicVersion,additionalVersion,undefined,'120003',expect.any(AbortSignal),[{...child,choice:'independent'}],undefined)
  expect(JSON.stringify(api.submit.mock.calls)).not.toMatch(/120003|Synthetic|DEMO/)
  expect(authorizeAnnual.mock.invocationCallOrder[0]).toBeLessThan(api.submit.mock.invocationCallOrder[0])
})

it.each(['pagehide','visibilitychange'])('rechecks the original receipt after %s during submit', async reason => {
  const mode = 'live' as const
  subjects.mockResolvedValue([{subjectId:self,kind:'self'}])
  reviewRegistration.mockResolvedValue({available:['name','nationality'], values:{name:'Sample name',nationality:'Sample nationality'}, remainingMs:() => 90000})
  const row = { ...memberForm, title: 'Annual', opensAt: endsAt, closesAt: endsAt, phase: 'scheduled' as const, layout: [], mode }
  const api = {
    query: vi.fn(), desk: vi.fn(), decide: vi.fn(), reset: vi.fn(),
    review: vi.fn().mockImplementation(async body => ({ operationId: body.operationId, mode, state: 'pending' })),
    submit: vi.fn().mockImplementation(() => new Promise(() => {})),
  }
  const refresh = vi.fn()
  render(<RegistrationFormPilot owner="verified" send={vi.fn()} client={client} intake={false} selfService hasAuthenticator scheduled={{row, api, refresh}} />)
  await click('Use my member details')
  fireEvent.click(await screen.findByLabelText('I agree to check these details for this event.'))
  fireEvent.change(screen.getByLabelText('Authenticator code'), {target:{value:'120002'}})
  await click(verifyText)
  await click('Review answers')
  expect(api.submit).not.toHaveBeenCalled()
  await click('Confirm and submit')
  await waitFor(() => expect(api.submit).toHaveBeenCalledOnce())
  const visibility = switchScreen()
  try {
    if (reason === 'pagehide') fireEvent(window, new Event('pagehide'))
    else { visibility.change(true); visibility.change(false) }
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(api.submit).toHaveBeenCalledOnce()
  } finally { visibility.restore() }
})


it('returns to the selected event from an optional member question', async () => {
  subjects.mockResolvedValue([{subjectId:self,kind:'self'}])
  reviewRegistration.mockResolvedValue({available:['name','nationality'],values:{name:'Example', nationality:'TW'},remainingMs:()=>90000})
  const row = {...memberForm, title:'Annual',opensAt:endsAt,closesAt:endsAt,phase:'scheduled' as const,layout:[],mode:'trial' as const}
  const api = {query:vi.fn(),desk:vi.fn(),decide:vi.fn(),reset:vi.fn(),review:vi.fn(),submit:vi.fn()}
  function Destination() {
    const location = useLocation()
    return location.pathname === '/profile/member-details' ? <p>{location.state?.registrationEvent}</p> : null
  }
  render(<MemoryRouter><Destination/><RegistrationFormPilot owner="verified" send={vi.fn()} client={client} intake={false}
    selfService hasAuthenticator scheduled={{row,api,refresh:vi.fn()}} /></MemoryRouter>)
  await click('Use my member details')
  fireEvent.click(await screen.findByLabelText('I agree to check these details for this event.'))
  fireEvent.change(screen.getByLabelText('Authenticator code'), {target:{value:'120002'}})
  await click(verifyText)
  fireEvent.click((await screen.findAllByRole('link',{name:'Complete my member details'}))[0])
  expect(await screen.findByText(eventId)).toBeVisible()
})
