import {
  createAccountSessionClient,
  createBrowserAccountAuthRuntime,
} from '@hallelujahhomechurch/account-client'
import {
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Portal } from './Portal'
import { BookingClient, BookingError, type Resource } from './transport'
import { messages } from '../i18n/messages'
import { bookingMessages as b } from './messages'

const t = messages.en.resources
const resource: Resource = {
  id: 'room-id',
  key: 'room',
  name: 'Taipei hall',
  approvalMode: 'manual',
  requiresEmailVerification: true,
}
const from = '2033-09-20T09:00',
  to = '2033-09-20T10:00'
function changeTime(input: HTMLElement, value: string) {
  fireEvent(input, createEvent.change(input, { target: { value } }))
}
afterEach(() => window.history.replaceState(null, '', '/'))
it('previews a guest request, verifies its email and keeps one write key on an ambiguous retry', async () => {
  const http = vi.fn<typeof fetch>().mockImplementation(async (url, opts) => {
    const p = String(url)
    if (p.endsWith('/resources')) return Response.json([resource])
    if (p.includes('/availability?'))
      return Response.json({ busyIntervals: [] })
    if (p.endsWith('/email-challenges'))
      return Response.json({
        challengeId: 'challenge',
        expiresAt: '2035-01-01T00:00:00Z',
      })
    if (p.endsWith('/verify'))
      return Response.json({
        proof: 'proof',
        expiresAt: '2035-01-01T00:00:00Z',
      })
    if (p.endsWith('/reservations') && opts?.method === 'POST') {
      const n = http.mock.calls.filter(
        ([u, o]) => String(u).endsWith('/reservations') && o?.method === 'POST',
      ).length
      return n === 1
        ? Response.json({ error: 'unavailable' }, { status: 503 })
        : Response.json({
            id: 'r',
            resourceId: 'room-id',
            status: 'requested',
            version: 1,
          })
    }
    throw Error('unexpected request ' + p)
  })
  const user = userEvent.setup()
  render(
    <Portal client={new BookingClient({ kind: 'guest' }, http)} locale="en" />,
  )
  await user.click(await screen.findByRole('button', { name: /Taipei hall/ }))
  changeTime(screen.getByLabelText(t.start), from)
  changeTime(screen.getByLabelText(t.end), to)
  await user.type(screen.getByLabelText(t.purpose), 'Choir')
  await user.click(screen.getByRole('button', { name: b.en.review }))
  const submit = await screen.findByRole('button', { name: b.en.confirm })
  expect(submit).toBeDisabled()
  await user.type(screen.getByLabelText(b.en.email), 'member@example.test')
  await user.click(screen.getByRole('button', { name: b.en.send }))
  await user.type(await screen.findByLabelText(b.en.code), '123456')
  await user.click(screen.getByRole('button', { name: b.en.check }))
  expect(await screen.findByText('m•••@example.test')).toBeVisible()
  await user.click(submit)
  expect(await screen.findByRole('alert')).toHaveTextContent(t.requestFailed)
  await user.click(submit)
  expect(await screen.findByText(t.awaitingReview)).toBeVisible()
  const calls = http.mock.calls.filter(
    ([u, o]) => String(u).endsWith('/reservations') && o?.method === 'POST',
  )
  expect(calls).toHaveLength(2)
  expect(new Headers(calls[0][1]?.headers).get('Idempotency-Key')).toBe(
    new Headers(calls[1][1]?.headers).get('Idempotency-Key'),
  )
  expect(new Headers(calls[0][1]?.headers).get('X-HHC-Booking-Proof')).toBe(
    'proof',
  )
})
it('requires a second explicit action to cancel a future reservation', async () => {
  const client = new BookingClient({
    kind: 'liff',
    profile: 'vehicle',
    context: 'opaque',
    token: () => 'line-token',
  })
  vi.spyOn(client, 'resources').mockResolvedValue({
    resources: [{ ...resource, approvalMode: 'automatic' }],
  })
  vi.spyOn(client, 'history').mockResolvedValue({
    reservations: [
      {
        id: 'r',
        resourceKey: resource.key,
        version: 2,
        status: 'approved',
        startsAt: '2035-02-02T01:00:00Z',
        endsAt: '2035-02-02T02:00:00Z',
      },
    ],
  })
  const submit = vi.spyOn(client, 'change').mockResolvedValue({
    id: 'r',
    resourceKey: 'room',
    version: 3,
    status: 'cancelled',
    startsAt: '2035-02-02T01:00:00Z',
    endsAt: '2035-02-02T02:00:00Z',
  })
  const user = userEvent.setup()
  render(<Portal client={client} locale="en" initialHistory />)
  await user.click(await screen.findByRole('button', { name: t.cancel }))
  expect(submit).not.toHaveBeenCalled()
  expect(screen.getByText(resource.name)).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: b.en.confirm + ' · ' + t.cancel }),
  )
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  expect(await screen.findByText(t.cancelled)).toBeVisible()
})

it('starts a binding transaction only on request, preserves the LINE page, and checks access again after return', async () => {
  const client = new BookingClient({
    kind: 'liff',
    profile: 'vehicle',
    context: 'from-group',
    token: () => 'line-token',
  })
  vi.spyOn(client, 'resources')
    .mockRejectedValueOnce(new Error('not bound'))
    .mockResolvedValue({ resources: [resource] })
  const start = vi
    .spyOn(client, 'bindingUrl')
    .mockResolvedValue('https://account.alive.org.tw/line/bind#token=fixture')
  const user = userEvent.setup()
  render(<Portal client={client} locale="en" />)
  const prepare = await screen.findByRole('button', { name: b.en.link })
  expect(start).not.toHaveBeenCalled()
  await user.click(prepare)
  const link = await screen.findByRole('link', { name: b.en.link })
  expect(link).toHaveAttribute('target', '_blank')
  expect(link).toHaveAttribute(
    'href',
    'https://account.alive.org.tw/line/bind#token=fixture',
  )
  await user.click(screen.getByRole('button', { name: t.retry }))
  expect(
    await screen.findByRole('button', { name: /Taipei hall/ }),
  ).toBeVisible()
  expect(
    screen.queryByRole('link', { name: b.en.link }),
  ).not.toBeInTheDocument()
})

it('gets fresh consent when a LINE vehicle changes from automatic to manual during confirmation', async () => {
  const client = new BookingClient({
    kind: 'liff',
    profile: 'vehicle',
    context: 'group-context',
    token: () => 'token',
  })
  const vehicle: Resource = {
    ...resource,
    key: 'van',
    name: 'Gospel van',
    requiresEmailVerification: false,
    approvalMode: 'automatic',
  }
  const manual: Resource = { ...vehicle, approvalMode: 'manual' }
  vi.spyOn(client, 'resources')
    .mockResolvedValueOnce({ resources: [vehicle] })
    .mockResolvedValue({
      resources: [manual],
      maskedEmail: 't•••@test.example',
    })
  vi.spyOn(client, 'availability').mockResolvedValue({
    busyIntervals: [],
    maskedEmail: 't•••@test.example',
  })
  const reserve = vi
    .spyOn(client, 'reserve')
    .mockRejectedValueOnce(new BookingError(409, 'policy_changed'))
    .mockResolvedValue({
      id: 'r',
      resourceKey: 'van',
      version: 1,
      status: 'requested',
      startsAt: '2033-09-20T01:00:00Z',
      endsAt: '2033-09-20T02:00:00Z',
    })
  vi.spyOn(client, 'history').mockResolvedValue({ reservations: [] })
  render(<Portal client={client} locale="en" initialResource="van" />)
  const user = userEvent.setup()
  changeTime(await screen.findByLabelText(t.start), from)
  changeTime(screen.getByLabelText(t.end), to)
  await user.type(screen.getByLabelText(t.purpose), 'Service')
  await user.click(screen.getByRole('button', { name: b.en.review }))
  expect(screen.queryByText(b.en.recipient)).not.toBeInTheDocument()
  await user.click(await screen.findByRole('button', { name: b.en.confirm }))
  expect(await screen.findByText(t.policyChanged)).toBeVisible()
  expect(
    screen.queryByRole('button', { name: b.en.confirm }),
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: b.en.review }))
  expect(await screen.findByText('t•••@test.example')).toBeVisible()
  await user.click(screen.getByRole('button', { name: b.en.confirm }))
  expect(await screen.findByText(t.awaitingReview)).toBeVisible()
  expect(
    reserve.mock.calls.map((call) => call[1].expectedApprovalMode),
  ).toEqual(['automatic', 'manual'])
})

it('lets the owner submit an overlapping date change and shows the retained and proposed slots until review', async () => {
  const client = new BookingClient({
    kind: 'liff',
    profile: 'venue',
    context: 'group-context',
    token: () => 'token',
  })
  const current = {
    id: 'r',
    resourceKey: 'room',
    version: 3,
    status: 'approved' as const,
    startsAt: '2033-09-20T01:00:00Z',
    endsAt: '2033-09-20T02:00:00Z',
  }
  const proposal = {
    startsAt: '2033-09-20T01:30:00.000Z',
    endsAt: '2033-09-20T02:30:00.000Z',
  }
  const pending = { ...current, version: 4, pendingReschedule: proposal }
  vi.spyOn(client, 'resources').mockResolvedValue({
    resources: [{ ...resource, requiresEmailVerification: false }],
    maskedEmail: 'm•••@test.example',
  })
  vi.spyOn(client, 'availability').mockResolvedValue({
    busyIntervals: [current],
  })
  vi.spyOn(client, 'history')
    .mockResolvedValueOnce({ reservations: [current] })
    .mockResolvedValue({ reservations: [pending] })
  const move = vi.spyOn(client, 'change').mockResolvedValue(pending)
  const user = userEvent.setup()
  render(<Portal client={client} locale="en" initialHistory />)
  await user.click(await screen.findByRole('button', { name: b.en.reschedule }))
  expect(screen.getByText(b.en.keep)).toBeVisible()
  changeTime(screen.getByLabelText(t.start), '2033-09-20T09:30')
  changeTime(screen.getByLabelText(t.end), '2033-09-20T10:30')
  await user.click(screen.getByRole('button', { name: b.en.review }))
  expect(move).not.toHaveBeenCalled()
  await user.click(await screen.findByRole('button', { name: b.en.confirm }))
  expect(await screen.findByText(new RegExp(b.en.changePending))).toBeVisible()
  expect(screen.getByText(t.statuses.approved)).toBeVisible()
  expect(move).toHaveBeenCalledWith(current, expect.any(String), undefined, {
    ...proposal,
    expectedApprovalMode: 'manual',
  })
})

it.each([true, false])(
  'uses only the signed-in account’s verified email for a nonmember (verified=%s)',
  async (verified) => {
    const runtime = createBrowserAccountAuthRuntime({
      client: createAccountSessionClient({ baseUrl: '/api/account/v1' }),
    })
    const email = verified ? 'actor@example.test' : undefined
    const client = new BookingClient({
      kind: 'member',
      subject: 'actor',
      runtime,
      verifiedEmail: email,
    })
    vi.spyOn(client, 'resources').mockResolvedValue({
      resources: [{ ...resource, approvalMode: 'automatic' }],
    })
    vi.spyOn(client, 'availability').mockResolvedValue({ busyIntervals: [] })
    const challenge = vi.spyOn(client, 'emailChallenge').mockResolvedValue({
      challengeId: 'test',
      expiresAt: '2035-01-01T00:00:00Z',
    })
    const user = userEvent.setup()
    render(<Portal client={client} locale="en" initialResource="room" />)
    changeTime(await screen.findByLabelText(t.start), from)
    changeTime(screen.getByLabelText(t.end), to)
    await user.type(screen.getByLabelText(t.purpose), 'Choir')
    await user.click(screen.getByRole('button', { name: b.en.review }))
    expect(
      screen.queryByRole('textbox', { name: 'Email' }),
    ).not.toBeInTheDocument()
    if (verified) {
      expect(await screen.findByText('Email · a•••@example.test')).toBeVisible()
      await user.click(screen.getByRole('button', { name: b.en.send }))
      expect(challenge).toHaveBeenCalledWith(
        email,
        expect.objectContaining({ resourceKey: 'room' }),
      )
    } else {
      expect(
        await screen.findByRole('link', { name: b.en.verifyEmail }),
      ).toHaveAttribute('href', 'https://account.alive.org.tw/profile')
      expect(challenge).not.toHaveBeenCalled()
      expect(
        screen.queryByRole('button', { name: b.en.confirm }),
      ).not.toBeInTheDocument()
    }
  },
)

it('pages through personal LINE bookings using the same private context and can return to page one', async () => {
  const calls: RequestInit[] = []
  const http = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url, options) => {
      if (String(url).endsWith('/resources'))
        return Response.json({ resources: [] })
      if (!String(url).endsWith('/vehicle/liff/status'))
        throw new Error('unexpected route')
      calls.push(options || {})
      const cursor = JSON.parse(String(options?.body)).cursor
      return Response.json({
        resources: [],
        reservations: [
          {
            id: cursor ? 'two' : 'one',
            resourceKey: cursor ? 'Second reservation' : 'First reservation',
            version: 1,
            status: 'cancelled',
            startsAt: '2033-12-01T05:00:00Z',
            endsAt: '2033-12-01T06:00:00Z',
          },
        ],
        ...(cursor ? {} : { nextCursor: 'opaque-next-page' }),
      })
    })
  const client = new BookingClient(
    {
      kind: 'liff',
      profile: 'vehicle',
      context: 'group-context',
      token: () => 'fixture-token',
    },
    http,
  )
  const user = userEvent.setup()
  render(<Portal client={client} locale="en" initialHistory />)
  expect(await screen.findByText('First reservation')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: b.en.previousPage }),
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: b.en.nextPage }))
  expect(await screen.findByText('Second reservation')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: b.en.nextPage }),
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: b.en.previousPage }))
  expect(await screen.findByText('First reservation')).toBeVisible()
  expect(calls.map((x) => JSON.parse(String(x.body)))).toEqual([
    {},
    { cursor: 'opaque-next-page' },
    {},
  ])
  expect(
    calls.every(
      (x) =>
        new Headers(x.headers).get('X-HHC-Booking-Context') === 'group-context',
    ),
  ).toBe(true)
})
