import {
  createAccountSessionClient,
  createBrowserAccountAuthRuntime,
} from '@hallelujahhomechurch/account-client'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Portal } from './Portal'
import type { ComponentProps } from 'react'
import type { DatePicker, Select } from '@hallelujahhomechurch/ui'
import { BookingClient, BookingError, type Resource } from './transport'
import { messages } from '../i18n/messages'
import { bookingMessages as b } from './messages'

// Exercise form state, API and navigation independently of calendar-segment event sequences.
// The shared widgets and their keyboard bounds are exercised in BookingTimeField.test.tsx.
vi.mock('@hallelujahhomechurch/ui', async importOriginal => ({
  ...await importOriginal<typeof import('@hallelujahhomechurch/ui')>(),
  DatePicker: ({ value, label, onChange }: ComponentProps<typeof DatePicker>) =>
    <input aria-label={label} type="date" value={value || ''} onChange={event => onChange(event.target.value)} />,
  Select: ({ selectedKey, label, items, onSelectionChange }: ComponentProps<typeof Select>) =>
    <select aria-label={label} value={selectedKey} onChange={event => onSelectionChange?.(event.target.value)}>
      {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select>,
}))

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
  if (!value.includes('T')) {
    fireEvent.change(input, { target: { value } })
    return
  }
  const [day, clock] = value.split('T')
  const [hour, minute] = clock.split(':')
  const [hours, minutes] = input.querySelectorAll('select')
  fireEvent.change(input.querySelector('input')!, { target: { value: day } })
  fireEvent.change(hours, { target: { value: hour } })
  fireEvent.change(minutes, { target: { value: minute } })
}
function civilTime(input: HTMLElement) {
  const [hours, minutes] = input.querySelectorAll('select')
  return input.querySelector('input')!.value + 'T' + hours.value + ':' + minutes.value
}
afterEach(() => window.history.replaceState(null, '', '/'))
it.each([false, true])(
  'retries an ambiguous guest write with its original proof and key after its local expiry, renewing only after a definitive server rejection (renew=%s)',
  async (renew) => {
    const deadline = Date.now() + 900_000
    let verifies = 0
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
          proof: 'proof' + ++verifies,
          expiresAt: new Date(deadline).toISOString(),
        })
      if (p.endsWith('/reservations') && opts?.method === 'POST') {
        const n = http.mock.calls.filter(
          ([u, o]) =>
            String(u).endsWith('/reservations') && o?.method === 'POST',
        ).length
        return n === 1
          ? Response.json({ error: 'unavailable' }, { status: 503 })
          : n === 2 && renew
            ? Response.json(
                { error: 'booking_email_verification_required' },
                { status: 428 },
              )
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
      <Portal
        client={new BookingClient({ kind: 'guest' }, http)}
        locale="en"
      />,
    )
    await user.click(await screen.findByRole('button', { name: /Taipei hall/ }))
    changeTime(screen.getByLabelText(t.start), from)
    changeTime(screen.getByLabelText(t.end), to)
    await user.type(screen.getByLabelText(t.purpose), 'Choir')
    await user.click(screen.getByRole('button', { name: b.en.review }))
    const submit = await screen.findByRole('button', {
      name: b.en.requestApproval,
    })
    expect(submit).toBeDisabled()
    await user.type(screen.getByLabelText(b.en.email), 'member@example.test')
    await user.click(screen.getByRole('button', { name: b.en.send }))
    await user.type(await screen.findByLabelText(b.en.code), '123456')
    await user.click(screen.getByRole('button', { name: b.en.check }))
    expect(await screen.findByText('m•••@example.test')).toBeVisible()
    await user.click(submit)
    expect(await screen.findByRole('alert')).toHaveTextContent(t.requestFailed)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(deadline + 1)
    try {
      await user.click(submit)
      if (renew) {
        expect(await screen.findByRole('alert')).toHaveTextContent(b.en.expired)
        await user.type(
          screen.getByLabelText(b.en.email),
          'member@example.test',
        )
        await user.click(screen.getByRole('button', { name: b.en.send }))
        await user.type(await screen.findByLabelText(b.en.code), '234567')
        await user.click(screen.getByRole('button', { name: b.en.check }))
        await user.click(submit)
      }
    } finally {
      clock.mockRestore()
    }
    expect(await screen.findByText(t.awaitingReview)).toBeVisible()
    const calls = http.mock.calls.filter(
      ([u, o]) => String(u).endsWith('/reservations') && o?.method === 'POST',
    )
    expect(calls).toHaveLength(renew ? 3 : 2)
    expect(
      new Set(
        calls.map(([, o]) => new Headers(o?.headers).get('Idempotency-Key')),
      ).size,
    ).toBe(1)
    expect(new Set(calls.map(([, o]) => o?.body)).size).toBe(1)
    expect(
      calls.map(([, o]) => new Headers(o?.headers).get('X-HHC-Booking-Proof')),
    ).toEqual(renew ? ['proof1', 'proof1', 'proof2'] : ['proof1', 'proof1'])
  },
)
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
    .mockRejectedValueOnce(new BookingError(403, 'booking_link_required'))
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
  expect(screen.getByLabelText(t.purpose)).toHaveValue('Church travel')
  await user.click(screen.getByRole('button', { name: b.en.review }))
  expect(await screen.findByText('Church travel')).toBeVisible()
  expect(reserve).not.toHaveBeenCalled()
  expect(screen.queryByText(b.en.recipient)).not.toBeInTheDocument()
  await user.click(await screen.findByRole('button', { name: b.en.bookNow }))
  expect(await screen.findByText(t.policyChanged)).toBeVisible()
  expect(
    screen.queryByRole('button', { name: b.en.bookNow }),
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: b.en.review }))
  expect(await screen.findByText('t•••@test.example')).toBeVisible()
  await user.click(screen.getByRole('button', { name: b.en.requestApproval }))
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
  await user.click(screen.getByRole('button', { name: b.en.review }))
  expect(
    screen.queryByRole('button', { name: b.en.requestMove }),
  ).not.toBeInTheDocument()
  expect(screen.getByLabelText(t.start)).toHaveFocus()
  expect(screen.getByLabelText(t.start)).toHaveAccessibleDescription(
    /different start or end/i,
  )
  expect(move).not.toHaveBeenCalled()
  changeTime(screen.getByLabelText(t.start), '2033-09-20T09:30')
  changeTime(screen.getByLabelText(t.end), '2033-09-20T10:30')
  await user.click(screen.getByRole('button', { name: b.en.review }))
  expect(move).not.toHaveBeenCalled()
  await user.click(
    await screen.findByRole('button', { name: b.en.requestMove }),
  )
  expect(await screen.findByText(new RegExp(b.en.changePending))).toBeVisible()
  expect(screen.getByText(t.statuses.approved)).toBeVisible()
  expect(
    screen.queryByRole('button', { name: b.en.reschedule }),
  ).not.toBeInTheDocument()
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
      ).toHaveAttribute('href', 'https://account-test.alive.org.tw/profile')
      expect(challenge).not.toHaveBeenCalled()
      expect(
        screen.queryByRole('button', { name: b.en.bookNow }),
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

it('renews a guest management proof in place, hides old records and resumes the same cancel intent', async () => {
  const client = new BookingClient({ kind: 'guest' })
  const row = {
    id: 'r',
    resourceId: resource.id,
    version: 2,
    status: 'approved' as const,
    startsAt: '2033-11-01T00:00:00Z',
    endsAt: '2033-11-01T01:00:00Z',
  }
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [resource] })
  const history = vi
    .spyOn(client, 'history')
    .mockResolvedValue({ reservations: [row] })
  vi.spyOn(client, 'emailChallenge').mockResolvedValue({
    challengeId: 'id',
    expiresAt: '2035-01-01T00:00:00Z',
  })
  vi.spyOn(client, 'verify')
    .mockResolvedValueOnce({ proof: 'old', expiresAt: '2035-01-01T00:00:00Z' })
    .mockResolvedValueOnce({ proof: 'new', expiresAt: '2035-01-01T00:00:00Z' })
  const cancel = vi
    .spyOn(client, 'change')
    .mockRejectedValueOnce(
      new BookingError(428, 'booking_email_verification_required'),
    )
    .mockResolvedValue({ ...row, status: 'cancelled' })
  const user = userEvent.setup()
  render(<Portal client={client} locale="en" initialHistory />)
  async function verify() {
    await user.type(
      await screen.findByLabelText(b.en.email),
      'guest@example.test',
    )
    await user.click(screen.getByRole('button', { name: b.en.send }))
    await user.type(await screen.findByLabelText(b.en.code), '123456')
    await user.click(screen.getByRole('button', { name: b.en.check }))
  }
  await verify()
  await user.click(await screen.findByRole('button', { name: t.cancel }))
  const confirm = b.en.confirm + ' · ' + t.cancel
  await user.click(await screen.findByRole('button', { name: confirm }))
  expect(await screen.findByRole('alert')).toHaveTextContent(b.en.expired)
  expect(screen.queryByText(resource.name)).not.toBeInTheDocument()
  await verify()
  expect(cancel).toHaveBeenCalledOnce()
  expect(history.mock.calls.map(([proof]) => proof)).toEqual(['old', 'new'])
  await user.click(await screen.findByRole('button', { name: confirm }))
  expect(await screen.findByText(t.cancelled)).toBeVisible()
  expect(cancel.mock.calls.map(([, key, proof]) => [key, proof])).toEqual([
    [cancel.mock.calls[0][1], 'old'],
    [cancel.mock.calls[0][1], 'new'],
  ])
})

it.each([
  [409, 'nonmember_limit_reached', b.en.quota],
  [409, 'resource_time_conflict', b.en.busySlot],
  [409, 'reservation_start_elapsed', b.en.elapsed],
  [412, 'version_mismatch', t.stale],
  [428, 'verified_review_contact_required', b.en.verifyEmail],
  [428, 'policy_acceptance_required', b.en.seeLegal],
  [429, 'booking_verification_limited', b.en.rateLimited],
  [409, 'private_backend_detail', t.requestFailed],
  [500, 'resource_time_conflict', t.requestFailed],
] as const)(
  'gives a LINE user an appropriate next action for %s/%s',
  async (status, code, detail) => {
    const client = new BookingClient({
      kind: 'liff',
      profile: 'venue',
      context: 'context',
      token: () => 'token',
    })
    vi.spyOn(client, 'resources').mockResolvedValue({
      resources: [{ ...resource, requiresEmailVerification: false }],
      maskedEmail: 'm•••@test.example',
    })
    vi.spyOn(client, 'availability').mockResolvedValue({ busyIntervals: [] })
    vi.spyOn(client, 'reserve').mockRejectedValue(
      new BookingError(status, code),
    )
    const user = userEvent.setup()
    render(<Portal client={client} locale="en" initialResource="room" />)
    changeTime(await screen.findByLabelText(t.start), from)
    changeTime(screen.getByLabelText(t.end), to)
    await user.type(screen.getByLabelText(t.purpose), 'Service')
    await user.click(screen.getByRole('button', { name: b.en.review }))
    await user.click(
      await screen.findByRole('button', { name: b.en.requestApproval }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    if (code === 'verified_review_contact_required')
      expect(
        screen.getByRole('link', { name: b.en.verifyEmail }),
      ).toHaveAttribute('href', 'https://account-test.alive.org.tw/profile')
  },
)

async function openBookingDetail() {
  const client = new BookingClient({ kind: 'guest' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [resource] })
  vi.spyOn(client, 'availability').mockResolvedValue({ busyIntervals: [] })
  render(<Portal client={client} locale="en" initialResource="room" />)
  await screen.findByLabelText(t.start)
}

it('keeps month browsing, an overnight draft, and the selection on return consistent', async () => {
  await openBookingDetail()
  const user = userEvent.setup()
  changeTime(screen.getByLabelText(t.start), '2033-09-20T23:00')
  changeTime(screen.getByLabelText(t.end), '2033-09-21T01:00')
  await user.click(screen.getByRole('button', { name: b.en.browseMonth }))
  expect(screen.getByLabelText(b.en.month)).toHaveValue('2033-09')
  changeTime(screen.getByLabelText(b.en.month), '2033-10')
  const date = await screen.findByRole('button', { name: /^2033-10-03 / })
  expect(date).toHaveAttribute('aria-pressed', 'false')
  expect(civilTime(screen.getByLabelText(t.start))).toBe('2033-09-20T23:00')
  await user.click(date)
  expect(civilTime(screen.getByLabelText(t.start))).toBe('2033-09-20T23:00')
  await user.click(screen.getByRole('button', { name: /^2033-10-04 / }))
  expect(civilTime(screen.getByLabelText(t.end))).toBe('2033-10-04T01:00')
  await user.type(screen.getByLabelText(t.purpose), 'Choir')
  await user.click(screen.getByRole('button', { name: b.en.review }))
  await user.click(await screen.findByRole('button', { name: b.en.back }))
  await user.click(screen.getByRole('button', { name: b.en.browseMonth }))
  expect(
    await screen.findByRole('button', { name: /^2033-10-03 / }),
  ).toHaveAttribute('aria-pressed', 'true')
})

it('opens with a future start and identifies the first invalid field with its correction', async () => {
  await openBookingDetail()
  const start = screen.getByLabelText(t.start) as HTMLInputElement
  expect(Date.parse(civilTime(start) + ':00+08:00')).toBeGreaterThan(Date.now())
  const end = screen.getByLabelText(t.end)
  changeTime(start, from)
  changeTime(end, from)
  await userEvent.click(screen.getByRole('button', { name: b.en.review }))
  expect(end).toHaveFocus()
  expect(end).toHaveAttribute('aria-invalid', 'true')
  expect(end).toHaveAccessibleDescription(/after the start/i)
})

it('identifies the church homepage and makes the selected resource the primary heading', async () => {
  await openBookingDetail()
  expect(
    screen.getByRole('heading', { level: 1, name: resource.name }),
  ).toBeVisible()
  expect(
    screen.getByRole('link', { name: /Hallelujah Home Church/ }),
  ).toHaveAttribute('href', 'https://www-test.alive.org.tw/en')
})

it('fills a free interval after a meeting without submitting, then previews the exact manual request', async () => {
  const client = new BookingClient({ kind: 'guest' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [resource] })
  vi.spyOn(client, 'availability').mockResolvedValue({
    busyIntervals: [
      { startsAt: '2033-09-20T01:00:00Z', endsAt: '2033-09-20T04:00:00Z' },
    ],
  })
  const reserve = vi.spyOn(client, 'reserve')
  render(<Portal client={client} locale="en" initialResource="room" />)
  await screen.findByLabelText(t.start)
  changeTime(screen.getByLabelText(t.start), from)
  changeTime(screen.getByLabelText(t.end), to)
  expect(await screen.findByText(b.en.busySlot)).toBeVisible()
  expect(screen.getByLabelText(t.start)).toHaveAccessibleDescription(
    b.en.busySlot,
  )
  await userEvent.click(
    await screen.findByRole('button', { name: 'Use this time slot 12:00–13:00' }),
  )
  expect(screen.queryByText(b.en.busySlot)).not.toBeInTheDocument()
  expect(civilTime(screen.getByLabelText(t.start))).toBe('2033-09-20T12:00')
  expect(civilTime(screen.getByLabelText(t.end))).toBe('2033-09-20T13:00')
  expect(screen.getByLabelText(t.start)).toHaveFocus()
  await userEvent.type(screen.getByLabelText(t.purpose), 'Choir')
  await userEvent.click(screen.getByRole('button', { name: b.en.review }))
  expect(
    await screen.findByRole('button', { name: b.en.requestApproval }),
  ).toBeDisabled()
  expect(reserve).not.toHaveBeenCalled()
})

it('keeps a known conflict blocked while browsing and checks the exact draft again when it is released', async () => {
  const client = new BookingClient({ kind: 'guest' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [resource] })
  const busy = { startsAt: from + ':00+08:00', endsAt: to + ':00+08:00' }
  const availability = vi.spyOn(client, 'availability').mockImplementation(async (_resource, start) => ({
    busyIntervals: start.startsWith('2033-08-31') ? [busy] : [],
  }))
  const user = userEvent.setup()
  render(<Portal client={client} locale="en" initialResource="room" />)
  const start = await screen.findByLabelText(t.start)
  changeTime(start, from)
  changeTime(screen.getByLabelText(t.end), to)
  const review = screen.getByRole('button', { name: b.en.review })
  await waitFor(() => expect(review).toBeDisabled())
  await user.click(screen.getByRole('button', { name: b.en.browseMonth }))
  await user.click(screen.getByRole('button', { name: b.en.nextMonth }))
  await screen.findByRole('button', { name: /^2033-10-01 / })
  expect(review).toBeDisabled()
  expect(screen.queryByRole('button', { name: b.en.recheckSlot })).toBeNull()
  await user.click(screen.getByRole('button', { name: b.en.previousMonth }))
  async function selectSameDay() {
    if (!screen.queryByRole('button', { name: /^2033-09-20 / })) {
      await user.click(screen.getByRole('button', { name: b.en.browseMonth }))
    }
    const date = await screen.findByRole('button', { name: /^2033-09-20 / })
    await user.click(date)
    await user.click(date)
  }
  await screen.findByRole('button', { name: /^2033-09-20 / })
  availability.mockRejectedValueOnce(new Error('offline'))
  await selectSameDay()
  expect(await screen.findByRole('alert')).toHaveTextContent(t.requestFailed)
  expect(review).toBeDisabled()
  availability.mockResolvedValue({ busyIntervals: [] })
  await selectSameDay()
  expect(availability).toHaveBeenCalledWith(resource, '2033-09-20T01:00:00.000Z', '2033-09-20T02:00:00.000Z', expect.any(AbortSignal))
  await waitFor(() => expect(review).toBeEnabled())
  expect(civilTime(start)).toBe(from)
  expect(screen.queryByText(b.en.busySlot)).toBeNull()
})

it('ignores a slow conflict response after the user changes the selected time', async () => {
  const client = new BookingClient({ kind: 'guest' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [resource] })
  const availability = vi.spyOn(client, 'availability').mockResolvedValue({ busyIntervals: [] })
  render(<Portal client={client} locale="en" initialResource="room" />)
  changeTime(await screen.findByLabelText(t.start), from)
  const end = screen.getByLabelText(t.end)
  changeTime(end, to)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: b.en.browseMonth }))
  const date = await screen.findByRole('button', { name: /^2033-09-20 / })
  const review = screen.getByRole('button', { name: b.en.review })
  let release!: () => void
  availability.mockImplementationOnce(() => new Promise((resolve) => {
    release = () => resolve({ busyIntervals: [{ startsAt: from + ':00+08:00', endsAt: to + ':00+08:00' }] })
  }))
  await user.click(date)
  await user.click(date)
  const signal = availability.mock.lastCall?.[3]
  expect(review).toBeDisabled()
  changeTime(end, '2033-09-20T11:00')
  expect(signal?.aborted).toBe(true)
  await waitFor(() => expect(review).toBeEnabled())
  await act(async () => release())
  expect(review).toBeEnabled()
  expect(screen.queryByText(b.en.busySlot)).toBeNull()
})

it('shows no suggested time on failed reads or on a fully occupied day', async () => {
  const client = new BookingClient({ kind: 'guest' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [resource] })
  const availability = vi
    .spyOn(client, 'availability')
    .mockRejectedValue(new Error('offline'))
  render(<Portal client={client} locale="en" initialResource="room" />)
  await screen.findByRole('button', { name: new RegExp(t.retry) })
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Unable to load available times',
  )
  changeTime(screen.getByLabelText(t.start), '2033-09-20T09:00')
  expect(
    await screen.findByRole('button', { name: new RegExp(t.retry) }),
  ).toBeVisible()
  expect(
    screen.queryByRole('button', { name: /^Use / }),
  ).not.toBeInTheDocument()
  availability.mockResolvedValue({
    busyIntervals: [
      { startsAt: '2033-09-19T16:00:00Z', endsAt: '2033-09-20T16:00:00Z' },
    ],
  })
  await userEvent.click(
    screen.getByRole('button', { name: new RegExp(t.retry) }),
  )
  expect(await screen.findByText(b.en.noFree)).toBeVisible()
  expect(
    screen.queryByRole('button', { name: /^Use / }),
  ).not.toBeInTheDocument()
})

it('explains a slot that elapsed on the server before activation without changing the draft', async () => {
  const initialTime = Date.parse('2033-09-20T02:00:50Z')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(initialTime)
  const now = vi.spyOn(BookingClient.prototype, 'serverTime').mockReturnValue(initialTime)
  try {
    await openBookingDetail()
    const start = screen.getByLabelText(t.start)
    changeTime(start, '2033-09-20T10:15')
    changeTime(screen.getByLabelText(t.end), '2033-09-20T11:15')
    const pick = await screen.findByRole('button', { name: 'Use this time slot 10:15–11:15' })
    now.mockReturnValue(Date.parse('2033-09-20T02:15:01Z'))
    fireEvent.click(pick)
    expect(await screen.findByText(b.en.elapsed)).toHaveAttribute(
      'role',
      'status',
    )
    expect(civilTime(start)).toBe('2033-09-20T10:15')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Use this time slot 10:30–11:30' }),
    )
    expect(civilTime(start)).toBe('2033-09-20T10:30')
    expect(screen.queryByText(b.en.elapsed)).not.toBeInTheDocument()
  } finally {
    now.mockRestore()
    clock.mockRestore()
  }
})

const eligibleVehicles: Resource[] = ['sedan', 'van', 'minibus'].map((key) => ({
  id: key,
  key,
  name: key,
  kind: 'vehicle',
  approvalMode: 'manual',
  requiresEmailVerification: true,
}))
const pickup = '2033-09-20T23:30',
  dropoff = '2033-09-21T01:15'
const overnightStart = '2033-09-20T15:30:00.000Z',
  overnightEnd = '2033-09-20T17:15:00.000Z'

it.each(['guest', 'liff'] as const)(
  'searches only eligible vehicles on the %s transport, confirms the entire overnight window and preserves OTP',
  async (kind) => {
    const lookups: string[] = []
    const http = vi.fn<typeof fetch>(async (url, options) => {
      const path = String(url),
        body = options?.body ? JSON.parse(String(options.body)) : undefined
      if (kind === 'liff') {
        expect(path).toMatch(/^\/api\/line\/booking\/vehicle\/liff\//)
        expect(new Headers(options?.headers).get('X-HHC-Booking-Context')).toBe(
          'fixture',
        )
      } else expect(path).toMatch(/^\/api\/operations\/booking\//)
      if (path.endsWith('/resources')) {
        const resources = [...eligibleVehicles, { ...resource, kind: 'venue' }]
        return Response.json(
          kind === 'liff'
            ? { resources, maskedEmail: 'x•••@example.test' }
            : resources,
        )
      }
      if (path.includes('/resource-search?')) {
        const query = new URL(path, 'http://localhost').searchParams
        expect(Object.fromEntries(query)).toEqual({ kind: 'vehicle', from: overnightStart, to: overnightEnd })
        return Response.json({ items: [eligibleVehicles[0]], asOf: overnightStart })
      }
      if (!path.includes('/availability')) throw Error('unexpected request')
      const key = body?.resourceKey ?? path.split('/').at(-2)
      const from =
        body?.from ??
        new URL(path, 'https://example.test').searchParams.get('from')
      const to =
        body?.to ?? new URL(path, 'https://example.test').searchParams.get('to')
      if (from === overnightStart && to === overnightEnd) lookups.push(key)
      if (key === 'minibus') return Response.json({}, { status: 503 })
      return Response.json({
        busyIntervals:
          key === 'van'
            ? [
                {
                  startsAt: '2033-09-20T15:00:00Z',
                  endsAt: '2033-09-20T23:30:00.000500+08:00',
                },
              ]
            : [
                { startsAt: '2033-09-20T14:00:00Z', endsAt: overnightStart },
                { startsAt: overnightEnd, endsAt: '2033-09-20T18:00:00Z' },
              ],
      })
    })
    const client = new BookingClient(
      kind === 'liff'
        ? {
            kind,
            profile: 'vehicle',
            context: 'fixture',
            token: () => 'fixture',
          }
        : { kind },
      http,
    )
    render(<Portal client={client} locale="en" />)
    fireEvent.click(await screen.findByRole('button', { name: kind === 'liff' ? b.en.fleetTitle : b.en.findByTime }))
    if (kind === 'guest') fireEvent.change(screen.getByLabelText(b.en.searchKind), { target: { value: 'vehicle' } })
    changeTime(screen.getByLabelText(b.en.pickup), pickup)
    changeTime(screen.getByLabelText(b.en.dropoff), dropoff)
    fireEvent.click(screen.getByRole('button', { name: b.en.fleetSearch }))
    expect(await screen.findByText(b.en.fleetMatches)).toBeVisible()
    if (kind === 'liff') expect(screen.getByText(b.en.fleetIncomplete)).toBeVisible()
    expect(lookups.sort()).toEqual(kind === 'liff' ? ['minibus', 'sedan', 'van'] : [])
    expect(screen.queryByText('van')).toBeNull()
    expect(screen.queryByText('minibus')).toBeNull()
    expect(screen.queryByText(resource.name)).toBeNull()
    expect(screen.queryByText(b.en.fleetEmpty)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /sedan/ }))
    expect(civilTime(screen.getByLabelText(b.en.pickup))).toBe(pickup)
    expect(civilTime(screen.getByLabelText(b.en.dropoff))).toBe(dropoff)
    const purpose = screen.getByLabelText(t.purpose)
    const exact = '祈'.repeat(300) + '🚐'.repeat(300)
    fireEvent.change(purpose, { target: { value: exact + '🚐' } })
    fireEvent.click(screen.getByRole('button', { name: b.en.review }))
    expect(await screen.findByText(b.en.purposeLimit)).toBeVisible()
    expect(purpose).toHaveFocus()
    expect(purpose).toHaveValue(exact + '🚐')
    expect(screen.queryByText(b.en.send)).toBeNull()
    fireEvent.change(purpose, { target: { value: exact } })
    expect(screen.queryByText(b.en.purposeLimit)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: b.en.review }))
    expect(await screen.findByText(b.en.send)).toBeVisible()
    expect(
      screen.getByRole('button', { name: b.en.requestApproval }),
    ).toBeDisabled()
    expect(screen.getByText(exact)).toBeVisible()
    expect(lookups.filter((key) => key === 'sedan')).toHaveLength(kind === 'liff' ? 2 : 1)
  },
)

it('cancels stale LINE fleet searches before checking additional vehicles and distinguishes a complete empty result', async () => {
  const client = new BookingClient({ kind: 'liff', profile: 'vehicle', context: 'issued', token: () => 'fixture' })
  vi.spyOn(client, 'resources').mockResolvedValue({
    resources: Array.from({ length: 8 }, (_, i) => ({
      ...eligibleVehicles[0],
      key: 'car-' + i,
      name: 'Car ' + i,
    })),
  })
  const deferred: Array<() => void> = []
  const availability = vi.spyOn(client, 'availability').mockImplementation(
    () =>
      new Promise((resolve) => {
        deferred.push(() => resolve({ busyIntervals: [] }))
      }),
  )
  render(<Portal client={client} locale="en" />)
  fireEvent.click(await screen.findByRole('button', { name: b.en.fleetTitle }))
  changeTime(screen.getByLabelText(b.en.pickup), pickup)
  changeTime(screen.getByLabelText(b.en.dropoff), dropoff)
  fireEvent.click(screen.getByRole('button', { name: b.en.fleetSearch }))
  await waitFor(() => expect(availability).toHaveBeenCalledTimes(4))
  changeTime(screen.getByLabelText(b.en.dropoff), '2033-09-21T02:30')
  expect(availability.mock.calls.every((call) => call[3]?.aborted)).toBe(true)
  availability.mockResolvedValue({
    busyIntervals: [{ startsAt: overnightStart, endsAt: overnightEnd }],
  })
  fireEvent.click(screen.getByRole('button', { name: b.en.fleetSearch }))
  expect(await screen.findByText(b.en.fleetEmpty)).toBeVisible()
  deferred.forEach((resolve) => resolve())
  await waitFor(() => expect(availability).toHaveBeenCalledTimes(12))
  expect(screen.queryByText('Car 0')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: b.en.browseAll }))
  expect(screen.getByText('Car 0')).toBeVisible()
})

it('shows no fleet search with only a venue in the caller catalog', async () => {
  const client = new BookingClient({ kind: 'guest' })
  vi.spyOn(client, 'resources').mockResolvedValue({
    resources: [{ ...resource, kind: 'venue' }],
  })
  render(<Portal client={client} locale="en" />)
  expect(await screen.findByText(resource.name)).toBeVisible()
  expect(screen.queryByText(b.en.fleetSearch)).toBeNull()
})

it('lets a driver finish a reported return once without an optional photo after an upload failure', async () => {
  const user = userEvent.setup()
  const client = new BookingClient({kind: 'member', subject: 'driver', runtime: createBrowserAccountAuthRuntime({ client: createAccountSessionClient({baseUrl: ''}) })})
  const trip = {id: 'trip', resourceName: 'Gospel van', resourceKind: 'vehicle' as const, status: 'approved' as const,
    startsAt: '2025-01-01T10:00:00Z', endsAt: '2025-01-01T12:00:00Z', version: 1}
  const returned = {...trip, vehicleReturn: {condition: 'issue' as const, note:'Flat tire', returnedAt:'2025-01-01T11:00:00Z'}}
  vi.spyOn(client,'resources').mockResolvedValue({resources: []})
  vi.spyOn(client,'history').mockResolvedValueOnce({reservations:[trip]}).mockResolvedValue({reservations:[returned]})
  vi.spyOn(client,'uploadReturnPhoto').mockRejectedValue(new Error('offline'))
  const submit = vi.spyOn(client,'returnVehicle').mockResolvedValue(returned)
  render(<Portal client={client} locale="en" initialHistory />)
  await user.click(await screen.findByRole('button',{name:'Return vehicle'}))
  expect(screen.getByRole('heading',{name:'Gospel van'})).toBeVisible()
  await user.click(screen.getByLabelText('Report a problem'))
  await user.type(screen.getByLabelText('Describe the problem'),'Flat tire')
  await user.upload(screen.getByLabelText('Photo (optional)'),new File(['image'],'photo.png',{type:'image/png'}))
  await user.click(screen.getByRole('button',{name:'Confirm return'}))
  await screen.findByRole('button',{name:'Retry upload'})
  expect(submit).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button',{name:'Return without photo'}))
  expect(await screen.findByText(/Returned at/)).toBeVisible()
  expect(submit).toHaveBeenCalledTimes(1)
  expect(submit).toHaveBeenCalledWith('trip',{condition:'issue',note:'Flat tire'},undefined)
})

it('renews an expired visitor proof before another vehicle return attempt', async () => {
  const client = new BookingClient({kind:'guest'})
  const row = {id:'trip', resourceName:'Test van',resourceKind:'vehicle' as const,status:'approved' as const,
    startsAt:'2025-10-02T01:00:00Z',endsAt:'2025-10-02T03:00:00Z',version:1}
  vi.spyOn(client,'resources').mockResolvedValue({resources:[]})
  vi.spyOn(client,'history').mockResolvedValue({reservations:[row]})
  vi.spyOn(client,'emailChallenge').mockResolvedValue({challengeId:'id', expiresAt:'2033-01-01T00:00:00Z'})
  const verify = vi.spyOn(client,'verify')
  const submit = vi.spyOn(client,'returnVehicle').mockRejectedValueOnce(new BookingError(428,'booking_email_verification_required')).mockResolvedValue(row)
  const user = userEvent.setup()
  render(<Portal client={client} locale="en" initialHistory />)
  for (const proof of ['first','renewed']) {
    verify.mockResolvedValueOnce({proof,expiresAt:'2033-01-01T00:00:00Z'})
    await user.type(await screen.findByLabelText(b.en.email),'driver@example.test')
    expect(screen.queryByText(row.resourceName)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:b.en.send}))
    await user.type(await screen.findByLabelText(b.en.code),'123456')
    await user.click(screen.getByRole('button',{name:b.en.check}))
    if (proof === 'first') await user.click(await screen.findByRole('button',{name:b.en.returnVehicle}))
    else expect(await screen.findByLabelText(b.en.normal)).not.toBeChecked()
    await user.click(screen.getByLabelText(b.en.normal))
    await user.click(screen.getByRole('button',{name:b.en.confirmReturn}))
  }
  expect(submit.mock.calls.map(call=>call[2])).toEqual(['first','renewed'])
})

it('filters the catalog by kind and keeps visible results while vehicle search times are edited', async () => {
  const client = new BookingClient({ kind: 'guest' })
  const van: Resource = { ...resource, key: 'van', name: 'Test van', kind: 'vehicle' }
  vi.spyOn(client, 'resources').mockResolvedValue({
    resources: [{ ...resource, kind: 'venue' }, van],
  })
  vi.spyOn(client, 'searchResources').mockResolvedValue({ items: [van], asOf: overnightStart })
  render(<Portal client={client} locale="en" />)
  const toggle = await screen.findByRole('button', { name: b.en.findByTime })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('button', { name: b.en.fleetSearch })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /^Venues / }))
  expect(screen.getByText(resource.name)).toBeVisible()
  expect(screen.queryByText(van.name)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /^Vehicles / }))
  expect(screen.queryByText(resource.name)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /^All / }))
  fireEvent.click(toggle)
  fireEvent.change(screen.getByLabelText(b.en.searchKind), { target: { value: 'vehicle' } })
  changeTime(screen.getByLabelText(b.en.pickup), pickup)
  changeTime(screen.getByLabelText(b.en.dropoff), dropoff)
  expect(screen.getByText(resource.name)).toBeVisible()
  expect(screen.getByText(van.name)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: b.en.fleetSearch }))
  await screen.findByText(b.en.fleetMatches)
  changeTime(screen.getByLabelText(b.en.dropoff), '2033-09-22T05:30')
  expect(screen.getByText(b.en.searchAgain)).toBeVisible()
  expect(screen.getByRole('button', { name: /Test van/ })).toBeDisabled()
})

it('applies each duration across Taipei midnight and focuses the invalid purpose textarea', async () => {
  await openBookingDetail()
  changeTime(screen.getByLabelText(t.start), '2033-09-20T23:30')
  for (const hours of [1, 2, 4, 6, 12]) {
    const shortcut = screen.getByRole('button', { name: hours === 1 ? '1 hour' : hours + ' hours' })
    fireEvent.click(shortcut)
    expect(shortcut).toHaveAttribute('aria-pressed', 'true')
    expect(civilTime(screen.getByLabelText(t.end))).toBe('2033-09-21T' + String(hours - 1).padStart(2, '0') + ':30')
  }
  fireEvent.click(screen.getByRole('button', { name: b.en.review }))
  const purpose = screen.getByRole('textbox', { name: t.purpose })
  expect(purpose.tagName).toBe('TEXTAREA')
  expect(purpose).toHaveFocus()
  expect(purpose).toHaveAttribute('aria-invalid', 'true')
})

it('filters requests and releases local previews and returned photos when dismissed', async () => {
  const client = new BookingClient({
    kind: 'member',
    subject: 'driver',
    runtime: createBrowserAccountAuthRuntime({
      client: createAccountSessionClient({ baseUrl: '' }),
    }),
  })
  const trip = {
    id: 'trip',
    resourceName: 'Van',
    resourceKind: 'vehicle' as const,
    status: 'approved' as const,
    startsAt: '2025-01-01T00:00:00Z',
    endsAt: '2033-01-01T00:00:00Z',
    version: 1,
  }
  const finished = {
    ...trip,
    id: 'past',
    resourceName: 'Old van',
    endsAt: '2025-01-02T00:00:00Z',
    vehicleReturn: {
      returnedAt: '2025-01-02T00:00:00Z',
      condition: 'normal' as const,
      photoId: 'image',
    },
  }
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [] })
  vi.spyOn(client, 'history').mockResolvedValue({ reservations: [trip, finished] })
  vi.spyOn(client, 'getReturnPhoto').mockResolvedValue(new Blob(['photo']))
  const urls = {
    createObjectURL: vi
      .fn()
      .mockReturnValueOnce('blob:first')
      .mockReturnValueOnce('blob:second')
      .mockReturnValueOnce('blob:third')
      .mockReturnValueOnce('blob:download'),
    revokeObjectURL: vi.fn(),
  }
  const NativeURL = globalThis.URL
  vi.stubGlobal('URL', Object.assign(class extends NativeURL {}, urls))
  try {
    const user = userEvent.setup()
    render(<Portal client={client} locale="en" initialHistory />)
    expect(await screen.findByRole('button', { name: 'All 2' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(screen.getByRole('button', { name: 'Active 1' }))
    expect(screen.queryByText('Old van')).toBeNull()
    await user.click(screen.getByRole('button', { name: b.en.returnVehicle }))
    const input = screen.getByLabelText(b.en.attachPhoto)
    const select = (name: string) =>
      user.upload(input, new File(['image'], name, { type: 'image/png' }))
    await user.upload(input, new File([], 'empty.png', { type: 'image/png' }))
    expect(input).toHaveAccessibleDescription(b.en.emptyPhoto)
    expect(screen.getByRole('button', { name: b.en.confirmReturn })).toBeDisabled()
    expect(urls.createObjectURL).not.toHaveBeenCalled()
    await user.click(screen.getByRole('radio', { name: b.en.normal }))
    expect(screen.getByRole('button', { name: b.en.withoutPhoto })).toBeEnabled()
    expect(screen.getByRole('button', { name: b.en.confirmReturn })).toBeDisabled()
    await select('one.png')
    expect(input).toHaveAttribute('aria-invalid', 'false')
    expect(screen.getByRole('button', { name: b.en.confirmReturn })).toBeEnabled()
    await select('two.png')
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:first')
    expect(screen.getByText('two.png')).toBeVisible()
    await user.click(screen.getByRole('button', { name: b.en.removePhoto }))
    expect(screen.queryByText('two.png')).toBeNull()
    expect(input).toHaveValue('')
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:second')
    await select('two.png')
    await user.click(screen.getByRole('button', { name: 'Past 1' }))
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:third')
    expect(screen.queryByRole('heading', { name: 'Van' })).toBeNull()
    await user.click(screen.getByRole('button', { name: b.en.viewPhoto }))
    expect(await screen.findByRole('img', { name: b.en.viewPhoto })).toBeVisible()
    await user.click(screen.getByRole('button', { name: b.en.hidePhoto }))
    expect(screen.queryByRole('img', { name: b.en.viewPhoto })).toBeNull()
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:download')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('chooses a separate end date across months and keeps the overnight draft when using a daily slot', async () => {
  const client = new BookingClient({ kind: 'guest' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [resource] })
  const availability = vi.spyOn(client, 'availability').mockResolvedValue({ busyIntervals: [] })
  render(<Portal client={client} locale="en" initialResource="room" />)
  const start = await screen.findByLabelText(t.start)
  const end = screen.getByLabelText(t.end)
  changeTime(start, '2033-09-30T22:00')
  changeTime(end, '2033-09-30T23:00')
  await userEvent.click(screen.getByRole('button', { name: b.en.browseMonth }))
  await userEvent.click(screen.getByRole('button', { name: /^2033-09-30 / }))
  expect(screen.getByRole('button', { name: b.en.review })).toBeDisabled()
  expect(screen.queryByRole('button', { name: /^Use / })).toBeNull()
  expect(screen.getByText(b.en.rangeEndPrompt)).toBeVisible()
  const monthEnd = screen.getByRole('button', { name: /^2033-09-30 / })
  monthEnd.focus()
  await userEvent.keyboard('{ArrowRight}')
  const monthStart = await screen.findByRole('button', { name: /^2033-10-01 / })
  await waitFor(() => expect(monthStart).toHaveFocus())
  await userEvent.click(await screen.findByRole('button', { name: /^2033-10-02 / }))
  expect(civilTime(start)).toBe('2033-09-30T22:00')
  expect(civilTime(end)).toBe('2033-10-02T23:00')
  const shownDays = screen.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)
  expect(shownDays).toEqual(expect.arrayContaining(['Fri, September 30', 'Sat, October 1', 'Sun, October 2']))
  changeTime(end, '2033-10-02T08:00')
  await userEvent.click(screen.getByRole('button', { name: 'Set end to 08:00' }))
  expect(end).toHaveFocus()
  changeTime(start, '2033-09-30T21:30')
  await userEvent.click(await screen.findByRole('button', { name: 'Set start to 21:30' }))
  expect(start).toHaveFocus()
  changeTime(start, '2033-09-30T22:00')
  expect(civilTime(start)).toBe('2033-09-30T22:00')
  expect(civilTime(end)).toBe('2033-10-02T08:00')
  await userEvent.type(screen.getByLabelText(t.purpose), 'Retreat')
  availability.mockResolvedValueOnce({ busyIntervals: [{
    startsAt: '2033-10-01T10:00:00+08:00', endsAt: '2033-10-01T12:00:00+08:00',
  }] })
  await userEvent.click(screen.getByRole('button', { name: b.en.review }))
  expect(await screen.findByRole('alert')).toHaveTextContent(b.en.busySlot)
  expect(availability).toHaveBeenCalledWith(resource, '2033-09-30T14:00:00.000Z', '2033-10-02T00:00:00.000Z')
  expect(screen.getByRole('button', { name: b.en.review })).toBeDisabled()
  changeTime(end, '2033-10-02T08:30')
  await waitFor(() => expect(screen.getByRole('button', { name: b.en.review })).toBeEnabled())
  expect(availability).toHaveBeenCalledWith(resource, '2033-09-30T14:00:00.000Z', '2033-10-02T00:30:00.000Z', expect.any(AbortSignal))
  expect(screen.getByLabelText(t.purpose)).toHaveValue('Retreat')
  await userEvent.click(screen.getByRole('button', { name: b.en.review }))
  expect(await screen.findByRole('button', { name: b.en.requestApproval })).toBeDisabled()
})

it('previews a reverse mouse drag and commits only on release, preserving the time of day', async () => {
  await openBookingDetail()
  const start = screen.getByLabelText(t.start)
  const end = screen.getByLabelText(t.end)
  changeTime(start, '2033-09-08T16:00')
  changeTime(end, '2033-09-08T18:30')
  await userEvent.click(screen.getByRole('button', { name: b.en.browseMonth }))
  const first = await screen.findByRole('button', { name: /^2033-09-10 / })
  const middle = screen.getByRole('button', { name: /^2033-09-11 / })
  const last = screen.getByRole('button', { name: /^2033-09-12 / })
  const pointer = { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1 }
  fireEvent.pointerDown(last, pointer)
  fireEvent.pointerOut(last, { ...pointer, relatedTarget: first })
  fireEvent.pointerOver(first, { ...pointer, relatedTarget: last })
  expect(middle).toHaveAttribute('aria-pressed', 'true')
  expect(civilTime(start)).toBe('2033-09-08T16:00')
  fireEvent.pointerUp(first, { ...pointer, buttons: 0 })
  expect(civilTime(start)).toBe('2033-09-10T16:00')
  expect(civilTime(end)).toBe('2033-09-12T18:30')
})

it('cancels an unfinished range with Escape or an outside release and accepts a same-day keyboard selection', async () => {
  await openBookingDetail()
  const start = screen.getByLabelText(t.start)
  changeTime(start, '2033-09-08T09:00')
  changeTime(screen.getByLabelText(t.end), '2033-09-08T10:00')
  await userEvent.click(screen.getByRole('button', { name: b.en.browseMonth }))
  const date = screen.getByRole('button', { name: /^2033-09-12 / })
  const pointer = { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1 }
  fireEvent.pointerDown(date, pointer)
  fireEvent.pointerUp(document.body, { ...pointer, buttons: 0 })
  expect(civilTime(start)).toBe('2033-09-08T09:00')
  date.focus()
  await userEvent.keyboard('{Enter}{Escape}')
  expect(civilTime(start)).toBe('2033-09-08T09:00')
  expect(screen.getByRole('button', { name: b.en.review })).toBeEnabled()
  date.focus()
  await userEvent.keyboard('{Enter}{Enter}')
  expect(civilTime(start)).toBe('2033-09-12T09:00')
  expect(civilTime(screen.getByLabelText(t.end))).toBe('2033-09-12T10:00')
})

const ownerClient = () => new BookingClient({
  kind: 'member', subject: 'driver',
  runtime: createBrowserAccountAuthRuntime({ client: createAccountSessionClient({ baseUrl: '' }) }),
})
const ownerRow = {
  id: 'original', resourceId: resource.id, version: 2,
  startsAt: '2033-09-20T01:00:00Z', endsAt: '2033-09-20T02:00:00Z',
  status: 'approved' as const,
}
it('uses server expiry, deadline and actions and refreshes history on return to the foreground', async () => {
  const client = ownerClient()
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [resource] })
  const pending = { ...ownerRow, id: 'pending', status: 'requested' as const, resourceName: 'Chapel',
    reviewOutcome: 'pending' as const, reviewDeadline: ownerRow.startsAt, availableActions: [] }
  const history = vi.spyOn(client, 'history').mockResolvedValueOnce({ reservations: [pending] })
    .mockResolvedValue({ reservations: [
      { ...pending, reviewOutcome: 'expired' },
      { ...ownerRow, reviewOutcome: 'change_expired', availableActions: ['reschedule'] },
    ] })
  render(<Portal client={client} initialHistory locale="en" />)
  await screen.findByText('Chapel')
  expect(screen.getByText(/Review deadline/)).toHaveTextContent('09:00')
  expect(screen.queryByText(t.cancel)).toBeNull()
  fireEvent.focus(window)
  await waitFor(() => expect(history).toHaveBeenCalledTimes(2))
  expect(await screen.findByText(b.en.reviewExpired)).toBeVisible()
  expect(screen.queryByText(t.cancel)).toBeNull()
  expect(screen.queryByText(b.en.pendingShort)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Active 1' }))
  expect(screen.queryByText('Chapel')).toBeNull()
  expect(screen.getByText(b.en.changeExpired)).toBeVisible()
  expect(screen.getByText(b.en.reschedule)).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: 'Past 1' }))
  expect(screen.getByText('Chapel')).toBeVisible()
})

it('pins unconfirmed returns and keeps a mobile draft on refresh, then records a normal return once', async () => {
  const client = ownerClient()
  const van = { ...ownerRow, id: 'trip', resourceKind: 'vehicle' as const, resourceName: 'Van',
    handoffState: 'return_unconfirmed' as const, canReturn: true, availableActions: [],
    startsAt: '2025-09-20T01:00:00Z', endsAt: '2025-09-20T02:00:00Z' }
  const done = { ...van, handoffState: 'returned' as const, canReturn: false,
    vehicleReturn: { returnedAt: '2025-09-20T02:05:00Z', condition: 'normal' as const } }
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [resource] })
  const history = vi.spyOn(client, 'history').mockResolvedValue({ reservations: [ownerRow,
    { ...van, id: 'old', resourceName: 'Old', handoffState: 'confirmed_by_staff', canReturn: false }, van] })
  const submit = vi.spyOn(client, 'returnVehicle').mockResolvedValue(done)
  render(<Portal client={client} initialHistory locale="en" />)
  await screen.findByText('Van')
  expect(screen.getAllByRole('article')[0]).toHaveTextContent('Van')
  expect(screen.getByText(b.en.returnUnconfirmed)).toBeVisible()
  expect(screen.getByText(b.en.staffConfirmed)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Active 2' }))
  fireEvent.click(screen.getByText(b.en.returnVehicle))
  fireEvent.click(screen.getByLabelText(b.en.normal))
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(history).toHaveBeenCalledTimes(2))
  expect(screen.getByLabelText(b.en.normal)).toBeChecked()
  history.mockResolvedValue({ reservations: [ownerRow, done] })
  const form = screen.getByText(b.en.confirmReturn).closest('form')!
  fireEvent.submit(form)
  fireEvent.submit(form)
  expect(await screen.findByText(/Returned at/)).toBeVisible()
  expect(submit).toHaveBeenCalledOnce()
  expect(submit).toHaveBeenCalledWith('trip', { condition: 'normal' }, undefined)
  expect(screen.queryByText(b.en.returnVehicle)).toBeNull()
})

it('rechecks an already selected history tab and follows server return eligibility despite local time', async () => {
  const client = ownerClient()
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [] })
  const history = vi.spyOn(client, 'history').mockResolvedValue({ reservations: [
    { ...ownerRow, resourceName: 'Van', resourceKind: 'vehicle', canReturn: true, availableActions: [] },
  ] })
  render(<Portal client={client} locale="en" initialHistory />)
  await screen.findByText('Van')
  fireEvent.click(screen.getByRole('link', { name: t.myReservations }))
  await waitFor(() => expect(history).toHaveBeenCalledTimes(2))
  expect(await screen.findByText(b.en.returnVehicle)).toBeEnabled()
})

const hall: Resource = { ...resource, kind: 'venue', approvalMode: 'automatic', requiresEmailVerification: false,
  capacity: 25, locationLabel: 'West wing', equipmentCodes: ['projector'], usageNotes: 'Leave chairs stacked.' }
const alternate: Resource = { ...hall, key: 'east', id: 'east-id', name: 'East hall', locationLabel: 'East wing' }
const asOf = '2033-09-01T01:00:00Z'
async function searchVenue() {
  fireEvent.click(await screen.findByRole('button', { name: 'Find available times' }))
  changeTime(screen.getByLabelText(t.start), from)
  changeTime(screen.getByLabelText(t.end), to)
  fireEvent.change(screen.getByLabelText('Number of people'), { target: { value: '20' } })
  fireEvent.click(screen.getByLabelText('Projector'))
  fireEvent.click(screen.getByRole('button', { name: 'Check availability' }))
}

it('keeps failed catalog loads distinct from empty results and offers guest sign-in when empty', async () => {
  const client = new BookingClient({ kind: 'guest' })
  const signIn = vi.fn().mockResolvedValue(undefined)
  vi.spyOn(client, 'resources').mockRejectedValueOnce(new Error()).mockResolvedValue({ resources: [] })
  render(<Portal client={client} locale="en" onSignIn={signIn} />)
  expect(await screen.findByRole('alert')).toHaveTextContent(t.loadFailed)
  expect(screen.queryByText(t.noResources)).toBeNull()
  fireEvent.click(screen.getByText(t.retry))
  expect(await screen.findByText(t.noResources)).toBeVisible()
  fireEvent.click(screen.getByText('Sign in to see member options'))
  expect(signIn).toHaveBeenCalledOnce()
})

it('retries failed venue searches, pages by cursor, aborts changed criteria and ignores late results', async () => {
  const client = new BookingClient({ kind: 'guest' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [hall, alternate] })
  let late!: () => void
  const search = vi.spyOn(client, 'searchResources')
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ items: [hall], asOf, nextCursor: 'two' })
    .mockResolvedValueOnce({ items: [alternate], asOf })
    .mockImplementationOnce(() => new Promise(resolve => { late = () => resolve({ items: [hall], asOf }) }))
    .mockResolvedValue({ items: [], asOf })
  const availability = vi.spyOn(client, 'availability')
  const onSignIn = vi.fn().mockResolvedValue(undefined)
  render(<Portal client={client} locale="en" onSignIn={onSignIn} />)
  await searchVenue()
  expect(await screen.findByRole('alert')).toHaveTextContent(t.loadFailed)
  expect(screen.queryByText(b.en.noAvailability)).toBeNull()
  fireEvent.click(screen.getByText(t.retry))
  expect(await screen.findByText('West wing')).toBeVisible()
  expect(screen.queryByText(alternate.name)).toBeNull()
  fireEvent.click(screen.getByText(b.en.nextPage))
  expect(await screen.findByText(alternate.name)).toBeVisible()
  expect(search.mock.calls[2][0]).toMatchObject({ cursor: 'two', kind: 'venue', equipment: ['projector'], minCapacity: 20 })
  fireEvent.click(screen.getByText(b.en.previousPage))
  await waitFor(() => expect(search).toHaveBeenCalledTimes(4))
  changeTime(screen.getByLabelText(t.end), '2033-09-20T11:30')
  expect(search.mock.calls[3][1]?.aborted).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Check availability' }))
  await act(async () => late())
  expect(await screen.findByText(b.en.noAvailability)).toBeVisible()
  expect(screen.queryByText(hall.name)).toBeNull()
  expect(search.mock.calls[4][0]).toMatchObject({ to: '2033-09-20T03:30:00.000Z' })
  expect(availability).not.toHaveBeenCalled()
  expect(screen.getByText(b.en.memberOptions)).toBeVisible()
})

it('preserves venue criteria, times and purpose after a competing submission and back navigation', async () => {
  const client = ownerClient()
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [hall, alternate] })
  vi.spyOn(client, 'history').mockResolvedValue({ reservations: [] })
  const search = vi.spyOn(client, 'searchResources')
    .mockResolvedValueOnce({ items: [hall], asOf }).mockResolvedValue({ items: [alternate], asOf })
  vi.spyOn(client, 'availability').mockResolvedValue({ busyIntervals: [] })
  const reserve = vi.spyOn(client, 'reserve').mockRejectedValue(new BookingError(409, 'resource_time_conflict'))
  render(<Portal client={client} locale="en" />)
  await searchVenue()
  await screen.findByText(b.en.venueMatches)
  fireEvent.click(screen.getByText(hall.name))
  expect(civilTime(screen.getByLabelText(t.start))).toBe(from)
  expect(screen.getByText(hall.usageNotes!)).toBeVisible()
  fireEvent.change(screen.getByLabelText(t.purpose), { target: { value: 'Choir' } })
  fireEvent.click(screen.getByText(b.en.review))
  fireEvent.click(await screen.findByText(b.en.bookNow))
  expect(await screen.findByRole('alert')).toHaveTextContent(b.en.busySlot)
  fireEvent.click(screen.getByText(b.en.findAnother))
  await screen.findByText(b.en.venueMatches)
  fireEvent.click(screen.getByText(alternate.name))
  expect(search).toHaveBeenCalledTimes(2)
  expect(search.mock.calls[1][0]).toEqual(search.mock.calls[0][0])
  expect(screen.getByLabelText(t.purpose)).toHaveValue('Choir')
  expect(civilTime(screen.getByLabelText(t.end))).toBe(to)
  expect(reserve).toHaveBeenCalledOnce()
  expect(reserve.mock.calls[0][1]).toMatchObject({ purpose: 'Choir', startsAt: '2033-09-20T01:00:00.000Z', endsAt: '2033-09-20T02:00:00.000Z' })
  fireEvent.click(screen.getByRole('button', { name: /←/ }))
  await waitFor(() => expect(search).toHaveBeenCalledTimes(3))
  expect(screen.getByLabelText('Projector')).toBeChecked()
  expect(screen.getByLabelText('Number of people')).toHaveValue(20)
  expect(location.href).not.toContain('Choir')
})

it('marks a temporarily unavailable vehicle and blocks direct booking', async () => {
  const client = new BookingClient({ kind: 'guest' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [{ ...eligibleVehicles[0], temporaryUnavailable: true }] })
  const availability = vi.spyOn(client, 'availability')
  render(<Portal client={client} locale="en" initialResource="sedan" />)
  expect(await screen.findByText(b.en.vehicleUnavailable)).toBeVisible()
  expect(screen.queryByText(b.en.review)).toBeNull()
  expect(availability).not.toHaveBeenCalled()
})

it('stops offering vehicle times on a temporary suspension discovered during availability', async () => {
  const client = new BookingClient({ kind: 'guest' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [eligibleVehicles[0]] })
  vi.spyOn(client, 'availability').mockRejectedValue(new BookingError(409, 'vehicle_unavailable'))
  render(<Portal client={client} locale="en" initialResource="sedan" />)
  expect(await screen.findByText(b.en.vehicleUnavailable)).toBeVisible()
  expect(screen.getByText(b.en.review)).toBeDisabled()
})

it('uses newer search details when a venue was absent from an earlier catalog', async () => {
  const client = new BookingClient({ kind: 'guest' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [hall] })
  vi.spyOn(client, 'searchResources').mockResolvedValue({ items: [alternate], asOf })
  vi.spyOn(client, 'availability').mockResolvedValue({ busyIntervals: [] })
  render(<Portal client={client} locale="en" />)
  await searchVenue()
  fireEvent.click(await screen.findByText(alternate.name))
  expect(screen.getByText(alternate.usageNotes!)).toBeVisible()
  expect(civilTime(screen.getByLabelText(t.start))).toBe(from)
})

it('shows LINE handoff outcomes without exposing a private receipt or inviting a second return', async () => {
  const client = new BookingClient({ kind: 'liff', profile: 'vehicle', context: 'issued', token: () => 'fixture' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: eligibleVehicles })
  const states = ['returned', 'issue', 'resolved', 'confirmed_by_staff'] as const
  vi.spyOn(client, 'history').mockResolvedValue({ reservations: states.map((handoffState) => ({
    ...ownerRow, id: handoffState, startsAt: '2025-01-01T00:00:00Z', endsAt: '2025-01-01T02:00:00Z',
    resourceKind: 'vehicle', resourceKey: 'sedan', handoffState,
  })) })
  render(<Portal client={client} locale="zh-Hant" initialHistory />)
  await screen.findByText('異常已解除')
  for (const label of ['已歸還', '已回報異常', '同工已確認交接']) {
    expect(screen.getByText(label)).toBeVisible()
  }
  expect(screen.queryByRole('link', { name: b['zh-Hant'].personalReturn })).toBeNull()
  expect(screen.queryByText(b['zh-Hant'].viewPhoto)).toBeNull()
})

it('retains the LINE personal handoff link for a missing return outside the current catalog', async () => {
  const client = new BookingClient({ kind: 'liff', profile: 'vehicle', context: 'issued', token: () => 'fixture' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [] })
  vi.spyOn(client, 'history').mockResolvedValue({ reservations: [{
    ...ownerRow, resourceKey: 'old-van', handoffState: 'return_unconfirmed', availableActions: [],
  }] })
  render(<Portal client={client} locale="en" initialHistory />)
  await screen.findByText(b.en.returnUnconfirmed)
  expect(screen.getByRole('link', { name: b.en.personalReturn })).toHaveAttribute('href', '/reservations')
})

it('lets Operations decide whether a window has elapsed when the device clock is fast', async () => {
  const client = ownerClient()
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [hall] })
  vi.spyOn(client, 'history').mockResolvedValue({ reservations: [] })
  const search = vi.spyOn(client, 'searchResources').mockResolvedValue({ items: [hall], asOf })
  vi.spyOn(client, 'availability').mockResolvedValue({ busyIntervals: [] })
  const reserve = vi.spyOn(client, 'reserve').mockRejectedValue(new BookingError(409, 'reservation_start_elapsed'))
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2033-09-20T02:15:00Z'))
  try {
    render(<Portal client={client} locale="en" />)
    await searchVenue()
    expect(search).toHaveBeenCalledOnce()
    await screen.findByText(b.en.venueMatches)
    fireEvent.click(screen.getByText(hall.name))
    fireEvent.click(await screen.findByRole('button', { name: 'Use this time slot 09:00–10:00' }))
    fireEvent.change(screen.getByLabelText(t.purpose), { target: { value: 'Choir' } })
    fireEvent.click(screen.getByText(b.en.review))
    fireEvent.click(await screen.findByText(b.en.bookNow))
    expect(reserve).toHaveBeenCalledOnce()
    expect(await screen.findByRole('alert')).toHaveTextContent(b.en.elapsed)
  } finally {
    clock.mockRestore()
  }
})

it.each(['alternative', 'close', 'browser'])('keeps a direct booking draft after a competing booking via %s', async (exit) => {
  const client = ownerClient()
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [hall, alternate] })
  vi.spyOn(client, 'history').mockResolvedValue({ reservations: [] })
  const search = vi.spyOn(client, 'searchResources').mockResolvedValue({ items: [alternate], asOf })
  vi.spyOn(client, 'availability').mockResolvedValue({ busyIntervals: [] })
  vi.spyOn(client, 'reserve').mockRejectedValue(new BookingError(409, 'resource_time_conflict'))
  render(<Portal client={client} locale="en" />)
  fireEvent.click(await screen.findByText(hall.name))
  changeTime(screen.getByLabelText(t.start), from)
  changeTime(screen.getByLabelText(t.end), to)
  fireEvent.change(screen.getByLabelText(t.purpose), { target: { value: 'Direct choir' } })
  fireEvent.click(screen.getByText(b.en.review))
  fireEvent.click(await screen.findByText(b.en.bookNow))
  expect(await screen.findByRole('alert')).toHaveTextContent(b.en.busySlot)
  if (exit === 'alternative') fireEvent.click(screen.getByText(b.en.findAnother))
  else if (exit === 'close') fireEvent.click(screen.getByRole('button', { name: /←/ }))
  else {
    window.history.replaceState(null, '', '/')
    fireEvent(window, new PopStateEvent('popstate'))
  }
  expect(search).toHaveBeenCalledOnce()
  await screen.findByText(b.en.venueMatches)
  expect(search.mock.calls[0][0]).toMatchObject({ kind: 'venue', from: '2033-09-20T01:00:00.000Z', to: '2033-09-20T02:00:00.000Z' })
  fireEvent.click(screen.getByText(alternate.name))
  expect(screen.getByLabelText(t.purpose)).toHaveValue('Direct choir')
  expect(civilTime(screen.getByLabelText(t.start))).toBe(from)
})

const unconfirmed = {
  ...ownerRow, id: 'missing', resourceKind: 'vehicle' as const, resourceName: 'Van 4',
  canReturn: true, handoffState: 'return_unconfirmed' as const, availableActions: [],
  startsAt: '2025-01-01T02:00:00Z', endsAt: '2025-01-01T03:00:00Z',
}
async function openReturnDraft() {
  const client = ownerClient()
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [] })
  const history = vi.spyOn(client, 'history').mockResolvedValue({ reservations: [unconfirmed] })
  const submit = vi.spyOn(client, 'returnVehicle')
  render(<Portal client={client} locale="en" initialHistory />)
  fireEvent.click(await screen.findByText(b.en.returnVehicle))
  fireEvent.click(screen.getByLabelText(b.en.issue))
  fireEvent.change(screen.getByLabelText(b.en.issueNote), { target: { value: 'Mirror' } })
  return { history, submit }
}

it.each([new Error('offline'), new BookingError(503, 'unavailable'), new BookingError(408, 'timeout')])(
  'retains an interrupted return draft on %s until successful revalidation', async (failure) => {
    const { history, submit } = await openReturnDraft()
    await userEvent.upload(screen.getByLabelText(b.en.attachPhoto), new File(['data'], 'mirror.jpg', { type: 'image/jpeg' }))
    history.mockRejectedValueOnce(failure)
    fireEvent.focus(window)
    expect(await screen.findByRole('alert')).toHaveTextContent(b.en.historyUnavailable)
    expect(screen.getByLabelText(b.en.issueNote)).toHaveValue('Mirror')
    expect(screen.getByText('mirror.jpg')).toBeVisible()
    const confirm = screen.getByText(b.en.confirmReturn)
    expect(confirm).toBeDisabled()
    fireEvent.submit(confirm.closest('form')!)
    expect(submit).not.toHaveBeenCalled()
    let resolve!: () => void
    history.mockImplementationOnce(() => new Promise(done => {
      resolve = () => done({ reservations: [unconfirmed] })
    }))
    fireEvent.click(screen.getByText(t.retry))
    expect(confirm).toBeDisabled()
    await act(async () => resolve())
    expect(confirm).toBeEnabled()
    expect(screen.getByLabelText(b.en.issueNote)).toHaveValue('Mirror')
    expect(screen.getByText('mirror.jpg')).toBeVisible()
  },
)

it('rechecks a 409 return conflict and shows staff confirmation without another submission', async () => {
  const { history, submit } = await openReturnDraft()
  history.mockResolvedValue({ reservations: [{ ...unconfirmed, canReturn: false, handoffState: 'confirmed_by_staff' }] })
  submit.mockRejectedValue(new BookingError(409, 'resource_time_conflict'))
  fireEvent.click(screen.getByText(b.en.confirmReturn))
  expect(await screen.findByText(b.en.staffConfirmed)).toBeVisible()
  expect(screen.queryByText(b.en.returnVehicle)).toBeNull()
  expect(submit).toHaveBeenCalledOnce()
})

it.each([503, 408])('preserves a successful return receipt when the following status request fails (%s)', async status => {
  const { history, submit } = await openReturnDraft()
  const completed = { ...unconfirmed, canReturn: false, handoffState: 'issue' as const,
    vehicleReturn: { returnedAt: '2025-01-01T03:30:00Z', condition: 'issue' as const, note: 'Mirror' } }
  history.mockRejectedValueOnce(new BookingError(status, 'unavailable')).mockResolvedValue({ reservations: [completed] })
  submit.mockResolvedValue(completed)
  fireEvent.click(screen.getByText(b.en.confirmReturn))
  await screen.findByRole('alert')
  expect(screen.getByText(/Returned at/)).toBeVisible()
  expect(screen.getByText(/Mirror/)).toBeVisible()
  expect(screen.queryByText(b.en.returnVehicle)).toBeNull()
  fireEvent.click(screen.getByText(t.retry))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(submit).toHaveBeenCalledOnce()
})

it.each([401, 403])('removes return data on an authorization failure (%s)', async status => {
  const { history } = await openReturnDraft()
  history.mockRejectedValueOnce(new BookingError(status, 'denied'))
  fireEvent.focus(window)
  await screen.findByRole('alert')
  expect(screen.queryByText(unconfirmed.resourceName)).toBeNull()
  expect(screen.queryByDisplayValue('Mirror')).toBeNull()
})

it('does not carry a previous return draft into a new runtime for the same member', async () => {
  const first = ownerClient()
  const second = ownerClient()
  vi.spyOn(first, 'resources').mockResolvedValue({ resources: [] })
  vi.spyOn(second, 'resources').mockResolvedValue({ resources: [] })
  vi.spyOn(first, 'history').mockResolvedValue({ reservations: [unconfirmed] })
  vi.spyOn(second, 'history').mockRejectedValueOnce(new BookingError(503, 'unavailable'))
    .mockResolvedValue({ reservations: [unconfirmed] })
  const view = render(<Portal client={first} locale="en" initialHistory />)
  fireEvent.click(await screen.findByText(b.en.returnVehicle))
  fireEvent.click(screen.getByLabelText(b.en.issue))
  fireEvent.change(screen.getByLabelText(b.en.issueNote), { target: { value: 'Old draft' } })
  view.rerender(<Portal client={second} locale="en" initialHistory />)
  await screen.findByRole('alert')
  expect(screen.queryByText(unconfirmed.resourceName)).toBeNull()
  expect(screen.queryByDisplayValue('Old draft')).toBeNull()
  fireEvent.click(screen.getByText(t.retry))
  await screen.findByText(unconfirmed.resourceName)
  expect(screen.queryByDisplayValue('Old draft')).toBeNull()
  expect(screen.queryByLabelText(b.en.issue)).toBeNull()
  expect(screen.getByText(b.en.returnVehicle)).toBeEnabled()
})

it.each(['requests', 'reschedule', 'cancel'] as const)(
  'checks private LINE history without repeating a %s write after an unknown result',
  async (action) => {
    const client = new BookingClient({ kind: 'liff', profile: 'venue', context: 'issued', token: () => 'fixture' })
    const resources = vi.spyOn(client, 'resources').mockResolvedValue({ resources: [hall], maskedEmail: 'old@example.test' })
    vi.spyOn(client, 'availability').mockResolvedValue({ busyIntervals: [] })
    const history = vi.spyOn(client, 'history')
    if (action !== 'requests') history.mockResolvedValueOnce({ reservations: [{
      ...ownerRow, resourceKey: hall.key, resourceName: 'Old private booking',
    }] })
    history.mockRejectedValueOnce(new BookingError(503, 'unavailable'))
      .mockResolvedValue({ reservations: [{ ...ownerRow, resourceName: 'Current booking' }] })
    const failure = new BookingError(503, 'booking_result_unknown')
    const reserve = vi.spyOn(client, 'reserve').mockRejectedValue(failure)
    const change = vi.spyOn(client, 'change').mockRejectedValue(failure)
    render(<Portal client={client} locale="en" initialResource={hall.key} initialHistory={action !== 'requests'} />)
    if (action === 'cancel') {
      fireEvent.click(await screen.findByText(t.cancel))
      fireEvent.click(screen.getByText(b.en.confirm + ' · ' + t.cancel))
    } else {
      if (action === 'reschedule') fireEvent.click(await screen.findByText(b.en.reschedule))
      changeTime(await screen.findByLabelText(t.start), '2033-09-20T11:00')
      changeTime(screen.getByLabelText(t.end), '2033-09-20T12:00')
      if (action === 'requests') fireEvent.change(screen.getByLabelText(t.purpose), { target: { value: 'Old purpose' } })
      fireEvent.click(screen.getByText(b.en.review))
      fireEvent.click(await screen.findByText(action === 'requests' ? b.en.bookNow : b.en.moveNow))
    }
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Do not submit again')
    expect(screen.queryByText(t.noLongerEligible)).toBeNull()
    expect(screen.queryByText(t.retry)).toBeNull()
    expect(screen.queryByText(/Old private booking|Old purpose|old@example/)).toBeNull()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    const oldCount = action === 'requests' ? 0 : 1
    expect(history).toHaveBeenCalledTimes(oldCount)
    fireEvent.click(screen.getByText('Check my requests'))
    expect(await screen.findByText(t.loadFailed)).toBeVisible()
    expect(resources).toHaveBeenCalledOnce()
    expect(screen.getByRole('alert')).toHaveTextContent('Do not submit again')
    fireEvent.click(screen.getByText('Check my requests'))
    expect(await screen.findByText('Current booking')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(history).toHaveBeenCalledTimes(oldCount + 2)
    expect(reserve.mock.calls.length + change.mock.calls.length).toBe(1)
    expect(action === 'requests' ? reserve.mock.calls[0][2] : change.mock.calls[0][1]).toBeTruthy()
  },
)

it('retains the same LINE request key on an ordinary service error and preserves a real rejection', async () => {
  const client = new BookingClient({ kind: 'liff', profile: 'venue', context: 'issued', token: () => 'fixture' })
  vi.spyOn(client, 'resources').mockResolvedValue({ resources: [hall] })
  vi.spyOn(client, 'availability').mockResolvedValue({ busyIntervals: [] })
  const reserve = vi.spyOn(client, 'reserve').mockRejectedValueOnce(new BookingError(503, 'unavailable'))
    .mockRejectedValueOnce(new BookingError(403, 'forbidden'))
  render(<Portal client={client} locale="en" initialResource={hall.key} />)
  changeTime(await screen.findByLabelText(t.start), from)
  changeTime(screen.getByLabelText(t.end), to)
  fireEvent.change(screen.getByLabelText(t.purpose), { target: { value: 'Choir' } })
  fireEvent.click(screen.getByText(b.en.review))
  fireEvent.click(await screen.findByText(b.en.bookNow))
  expect(await screen.findByRole('alert')).toHaveTextContent(t.requestFailed)
  fireEvent.click(screen.getByText(b.en.bookNow))
  expect(await screen.findByText(t.noLongerEligible)).toBeVisible()
  expect(screen.queryByText('Check my requests')).toBeNull()
  expect(reserve.mock.calls[1][2]).toBe(reserve.mock.calls[0][2])
})

it.each([
  ['zh-Hant', 403, '原群組', '勿重複送件', 'vehicle'],
  ['zh-Hant', 403, '原群組', '勿重複送件', 'venue'],
  ['zh-Hans', 401, '原群组', '请勿重复提交'],
  ['en', 401, 'original LINE group', 'Do not submit again'],
  ['ja', 403, '元のLINEグループ', '再送信しないでください'],
  ['ko', 403, '원래 LINE 그룹', '다시 제출하지 마세요'],
] as const)('guides %s users back to their LINE group when status returns %s after an unknown write',
  async (locale, status, group, warning, profile = 'vehicle') => {
    const client = new BookingClient({ kind: 'liff', profile, context: 'issued', token: () => 'fixture' })
    const labels = b[locale]
    const text = messages[locale].resources
    const resources = vi.spyOn(client, 'resources').mockResolvedValue({ resources: [hall] })
    const history = vi.spyOn(client, 'history').mockResolvedValueOnce({ reservations: [{
      ...ownerRow, resourceKey: hall.key, resourceName: 'Previous booking',
    }] }).mockRejectedValue(new BookingError(status, 'forbidden'))
    const cancel = vi.spyOn(client, 'change').mockRejectedValue(new BookingError(503, 'booking_result_unknown'))
    render(<Portal client={client} locale={locale} initialHistory />)
    fireEvent.click(await screen.findByText(text.cancel))
    fireEvent.click(screen.getByText(labels.confirm + ' · ' + text.cancel))
    fireEvent.click(await screen.findByText(labels.checkRequests))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(group))
    expect(screen.getByRole('alert')).toHaveTextContent(warning)
    expect(screen.getByRole('alert')).toHaveTextContent(profile === 'vehicle' ? '小哈 我的預約' : '場地預約 我的預約')
    expect(screen.queryByText(text.noLongerEligible)).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByText('Previous booking')).toBeNull()
    fireEvent.focus(window)
    fireEvent(document, new Event('visibilitychange'))
    expect(history).toHaveBeenCalledTimes(2)
    expect(resources).toHaveBeenCalledOnce()
    expect(cancel).toHaveBeenCalledOnce()
    expect(cancel.mock.calls[0][1]).toBeTruthy()
  },
)

it('rechecks the same LINE request on returning from external HHC sign-in without creating another link or booking', async () => {
  const external = vi.fn()
  const user = userEvent.setup()
  const client = new BookingClient({
    kind: 'liff', profile: 'vehicle', context: 'from-group', token: () => 'fixture', openBinding: external,
  })
  const resources = vi.spyOn(client, 'resources')
    .mockRejectedValueOnce(new BookingError(403, 'booking_link_required'))
    .mockResolvedValue({ resources: [resource] })
  const target = 'https://account-test.alive.org.tw/line/bind#token=fixture'
  const bind = vi.spyOn(client, 'bindingUrl').mockResolvedValue(target)
  const reserve = vi.spyOn(client, 'reserve')
  render(<Portal client={client} locale="en" />)
  await user.click(await screen.findByRole('button', { name: b.en.link }))
  await user.click(await screen.findByRole('link', { name: b.en.link }))
  expect(external).toHaveBeenCalledWith(target)
  fireEvent(document, new Event('visibilitychange'))
  expect(await screen.findByRole('button', { name: /Taipei hall/ })).toBeVisible()
  expect(resources).toHaveBeenCalledTimes(2)
  expect(bind).toHaveBeenCalledOnce()
  expect(reserve).not.toHaveBeenCalled()
})

it('does not suggest re-linking for an expired helper entry or the wrong group member', async () => {
  const client = new BookingClient({kind:'liff',profile:'vehicle',context:'invalid',token:()=> 'fixture'})
  vi.spyOn(client, 'resources').mockRejectedValue(new BookingError(403, 'booking_forbidden'))
  render(<Portal client={client} locale="en" />)
  expect(await screen.findByRole('alert')).toHaveTextContent(b.en.lineFailed)
  expect(screen.queryByRole('button', { name: b.en.link })).toBeNull()
})

it('shows a private LINE time suggestion but only reschedules the selected booking after confirmation', async () => {
  const client = new BookingClient({ kind: 'liff', profile: 'vehicle', context: 'issued', token: () => 'fixture' })
  const row = { id: 'mine', resourceKey: 'van', version: 3, status: 'approved' as const,
    startsAt: '2033-09-20T01:00:00Z', endsAt: '2033-09-20T03:00:00Z' }
  const proposal = { startsAt: '2033-09-20T01:30:00Z', endsAt: '2033-09-20T03:30:00Z' }
  vi.spyOn(client,'resources').mockResolvedValue({resources:[{key:'van',kind:'vehicle',name:'Van',approvalMode:'automatic'}]})
  vi.spyOn(client,'availability').mockResolvedValue({busyIntervals:[row]})
  vi.spyOn(client,'history').mockResolvedValue({reservations:[row],vehicleWindow:{kind:'reschedule', ...proposal}})
  const move = vi.spyOn(client,'change').mockResolvedValue({...row,...proposal,version:4})
  const user = userEvent.setup()
  render(<Portal client={client} locale="en" initialHistory />)
  await user.click(await screen.findByRole('button',{name:b.en.reschedule}))
  expect(civilTime(screen.getByLabelText(b.en.pickup))).toBe('2033-09-20T09:30')
  expect(civilTime(screen.getByLabelText(b.en.dropoff))).toBe('2033-09-20T11:30')
  await user.click(screen.getByRole('button',{name:b.en.review}))
  expect(move).not.toHaveBeenCalled()
  await user.click(await screen.findByRole('button',{name:b.en.moveNow}))
  expect(move).toHaveBeenCalledOnce()
  expect(move.mock.calls[0][0]).toEqual(row)
})

it('marks only the matching active LINE booking and does not treat a conflict as a proposed change', async () => {
  const client = new BookingClient({ kind: 'liff', profile: 'vehicle', context: 'issued', token: () => 'fixture' })
  const row = { id: 'mine', resourceKey: 'van', version: 3, status: 'approved' as const,
    startsAt: '2033-09-20T01:00:00Z', endsAt: '2033-09-20T03:00:00Z' }
  const probe = { startsAt: '2033-09-20T01:30:00Z', endsAt: '2033-09-20T03:30:00Z' }
  vi.spyOn(client,'resources').mockResolvedValue({resources:[{key:'van',kind:'vehicle',name:'Van',approvalMode:'automatic'}]})
  vi.spyOn(client,'availability').mockResolvedValue({busyIntervals:[row]})
  vi.spyOn(client,'history').mockResolvedValue({reservations:[row,
    {...row,id:'cancelled',status:'cancelled'},
    {...row,id:'adjacent',startsAt:probe.endsAt,endsAt:'2033-09-20T04:00:00Z'}],
    vehicleWindow:{kind:'overlap', ...probe}})
  const move = vi.spyOn(client,'change')
  const user = userEvent.setup()
  render(<Portal client={client} locale="en" initialHistory />)
  expect(await screen.findByText(b.en.lineOverlap)).toBeVisible()
  await user.click(screen.getAllByRole('button',{name:b.en.reschedule})[0])
  expect(civilTime(screen.getByLabelText(b.en.pickup))).toBe('2033-09-20T09:00')
  expect(move).not.toHaveBeenCalled()
})
