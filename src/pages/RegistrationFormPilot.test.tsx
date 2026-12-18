import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { RegistrationFormPilot } from './RegistrationFormPilot'

const { subjects, sameSession } = vi.hoisted(() => ({ subjects: vi.fn(), sameSession: vi.fn() }))
vi.mock('../lib/member-details', () => ({ MemberSubjectClient: class { subjects = subjects; sameSession = sameSession } }))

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
      { ID: question, Label: 'Meals', Kind: 'single', Options: [{ ID: choice, Label: 'Yes' }] },
    ] },
    { ID: crypto.randomUUID(), Title: 'Details', Questions: [
      { ID: note, Label: 'Note', Kind: 'short', Required: true, Individual: true, When: [{ Parent: question, Option: choice }] },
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
