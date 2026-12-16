import { describe, expect, it, vi } from 'vitest'
import { BookingClient, type Draft, type Reservation } from './transport'
import { bookingDestination } from '../lib/booking-destination'

const draft: Draft = {
  purpose: 'Choir',
  startsAt: '2033-12-01T05:00:00Z',
  endsAt: '2033-12-01T06:00:00Z',
  expectedApprovalMode: 'manual',
}
const resource = { id: 'resource-1', key: 'dance-room', name: 'Dance room' }
const row: Reservation = {
  ...draft,
  id: 'reservation-1',
  resourceKey: resource.key,
  version: 3,
  status: 'approved',
}
const fetcher = () =>
  vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true }))
describe('booking browser transport', () => {
  it('only uses an issued LINE context and profile for reading, writing, verification and changes', async () => {
    const http = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        Response.json({ ok: true, resources: [] }),
      )
    const client = new BookingClient(
      {
        kind: 'liff',
        context: 'issued',
        profile: 'venue',
        token: () => 'line-token',
      },
      http,
    )
    await client.resources()
    await client.emailChallenge('untrusted@example.test', {
      ...draft,
      resourceKey: resource.key,
    })
    await client.verify('challenge', '123456', {
      ...draft,
      resourceKey: resource.key,
    })
    await client.reserve(resource, draft, 'client-key', 'draft-proof')
    await client.change(row, 'cancel-key')
    await client.change(row, 'reschedule-key', undefined, {
      startsAt: draft.startsAt,
      endsAt: draft.endsAt,
      expectedApprovalMode: 'manual',
    })
    expect(
      http.mock.calls.map(([url]) => String(url).split('/').at(-1)),
    ).toEqual([
      'resources',
      'email-challenges',
      'verify-email-challenge',
      'requests',
      'cancel',
      'reschedule',
    ])
    for (const [url, opts] of http.mock.calls) {
      expect(url).toMatch(/^\/api\/line\/booking\/venue\/liff\//)
      const headers = new Headers(opts?.headers)
      expect(headers.get('Authorization')).toBe('Bearer line-token')
      expect(headers.get('X-HHC-Booking-Context')).toBe('issued')
      expect(opts?.credentials).toBe('omit')
      expect(opts?.body).not.toContain('untrusted@example')
    }
    expect(JSON.parse(String(http.mock.calls[3][1]?.body))).toEqual({
      ...draft,
      resourceKey: resource.key,
      guestProof: 'draft-proof',
    })
    expect(JSON.parse(String(http.mock.calls[4][1]?.body))).toMatchObject({
      version: 3,
      reservationId: row.id,
    })
    expect(
      new Headers(http.mock.calls[3][1]?.headers).get('Idempotency-Key'),
    ).toBe('client-key')
  })
  it('reads the Operations projection only through an active member transport', async () => {
    const subject = 'member'
    const getSnapshot = vi.fn().mockReturnValue({ status: 'authenticated', session: { user: { id: subject } } })
    const getAccessToken = vi.fn().mockResolvedValue('current-token')
    const runtime = { getSnapshot, getAccessToken } as unknown as Extract<ConstructorParameters<typeof BookingClient>[0], { kind: 'member' }>['runtime']
    const snapshot = { responsibilities: [], orgRoles: [] }
    const http = vi.fn<typeof fetch>().mockResolvedValue(Response.json(snapshot))
    const member = new BookingClient({ kind: 'member', subject, runtime }, http)
    const signal = new AbortController().signal

    await expect(new BookingClient({ kind: 'guest' }, http).getMyAccess(signal)).rejects.toMatchObject({ status: 401 })
    await expect(member.getMyAccess(signal)).resolves.toEqual(snapshot)
    expect(http).toHaveBeenCalledExactlyOnceWith('/api/operations/me/access', expect.objectContaining({
      method: 'GET', signal, cache: 'no-store', redirect: 'error',
    }))
    expect(new Headers(http.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer current-token')

    getAccessToken.mockImplementationOnce(async () => {
      getSnapshot.mockReturnValue({ status: 'authenticated', session: { user: { id: 'different-member' } } })
      return 'different-token'
    })
    await expect(member.getMyAccess(signal)).rejects.toMatchObject({ code: 'session_changed' })
    expect(http).toHaveBeenCalledOnce()
  })

  it('reports an invalid availability response without showing free time', async () => {
    const client = new BookingClient({ kind: 'guest' }, fetcher())
    await expect(
      client.availability(resource, draft.startsAt, draft.endsAt),
    ).rejects.toMatchObject({ code: 'invalid_availability' })
  })

  it('never downgrades an expired LINE session to the guest or member portal', async () => {
    const http = fetcher()
    await expect(
      new BookingClient(
        {
          kind: 'liff',
          profile: 'vehicle',
          context: 'issued',
          token: () => null,
        },
        http,
      ).history(),
    ).rejects.toMatchObject({ status: 401 })
    expect(http).not.toHaveBeenCalled()
  })
  it('binds the visitor proof to one API call and omits ambient Account cookies', async () => {
    const http = fetcher()
    await new BookingClient({ kind: 'guest' }, http).reserve(
      resource,
      draft,
      'one-attempt',
      'email-proof',
    )
    const [url, opts] = http.mock.calls[0]
    expect(url).toBe('/api/operations/booking/reservations')
    expect(opts?.credentials).toBe('omit')
    expect(new Headers(opts?.headers).get('X-HHC-Booking-Proof')).toBe(
      'email-proof',
    )
    expect(JSON.parse(String(opts?.body))).toEqual({
      ...draft,
      resourceId: 'resource-1',
    })
  })
  it('retains only known deep links in an independent app', () => {
    expect(bookingDestination('/resources')).toBe(
      'https://booking-test.alive.org.tw/',
    )
    expect(bookingDestination('/resources/reservations')).toBe(
      'https://booking-test.alive.org.tw/reservations',
    )
    expect(bookingDestination('/resources/main-hall')).toBe(
      'https://booking-test.alive.org.tw/resources/main-hall',
    )
    expect(bookingDestination('/resources/../security')).toBe(null)
    expect(bookingDestination('/booking/liff/venue')).toBe(null)
  })
})

it('accepts a positive interval within one millisecond, and rejects equal and reversed instants across offsets', async () => {
  const slot = {
    startsAt: '2033-12-01T14:00:00.000001+08:00',
    endsAt: '2033-12-01T06:00:00.000500Z',
  }
  const http = vi.fn<typeof fetch>()
  const client = new BookingClient({ kind: 'guest' }, http)
  http.mockResolvedValueOnce(Response.json({ busyIntervals: [slot] }))
  expect(
    (await client.availability(resource, draft.startsAt, draft.endsAt))
      .busyIntervals,
  ).toEqual([slot])
  for (const endsAt of [
    '2033-12-01T06:00:00.000001000Z',
    '2033-12-01T06:00:00.000000999Z',
  ]) {
    http.mockResolvedValueOnce(
      Response.json({ busyIntervals: [{ ...slot, endsAt }] }),
    )
    await expect(
      client.availability(resource, draft.startsAt, draft.endsAt),
    ).rejects.toMatchObject({ code: 'invalid_availability' })
  }
})

it('sends a private return image and records its attachment using the current visitor proof', async () => {
  const file = new File(['image bytes'], 'vehicle.jpg', { type: 'image/jpeg' })
  const http = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ photoId: 'photo' }))
    .mockResolvedValueOnce(Response.json({ ...row, vehicleReturn: { condition: 'normal' } }))
  const client = new BookingClient({ kind: 'guest' }, http)
  const { photoId } = await client.uploadReturnPhoto(row.id, file, 'current-proof')
  await client.returnVehicle(row.id, {condition: 'normal', photoId}, 'current-proof')
  const [url, upload] = http.mock.calls[0]
  expect(url).toBe('/api/operations/booking/reservations/reservation-1/return-photo')
  expect(upload?.body).toBe(file)
  expect(new Headers(upload?.headers).get('Content-Type')).toBe('image/jpeg')
  for (const [, request] of http.mock.calls) {
    expect(new Headers(request?.headers).get('X-HHC-Booking-Proof')).toBe('current-proof')
    expect(request?.cache).toBe('no-store')
  }
  expect(JSON.parse(String(http.mock.calls[1][1]?.body))).toEqual({ condition: 'normal', photoId: 'photo' })
})

it('only reads the projected image for this resource through its own transport', async () => {
  const http = vi.fn<typeof fetch>().mockResolvedValue(new Response('image', { headers: { 'Content-Type': 'image/png' } }))
  const client = new BookingClient({ kind: 'guest' }, http)
  const signal = new AbortController().signal
  const resource = { key: 'room', name: 'Room', id: '00000000-0000-4000-8000-000000000101' }
  const id = 'a'.repeat(32)
  const url = '/api/operations/booking/resources/' + resource.id + '/photos/' + id
  for (const invalid of ['https://example.test' + url, url + '?token=test', url.replace('/booking/', '/me/')]) {
    await expect(client.resourcePhoto(resource, { id, url: invalid }, signal)).rejects.toMatchObject({ code: 'invalid_photo_url' })
  }
  expect(http).not.toHaveBeenCalled()
  await expect(client.resourcePhoto(resource, { id, url }, signal)).resolves.toMatchObject({ type: 'image/png', size: 5 })
  expect(http).toHaveBeenCalledWith(url, expect.objectContaining({ credentials: 'omit', signal }))
})

it('preserves owner decisions including explicit empty actions and rejects a malformed owner list', async () => {
  const projection = { ...row, availableActions: [], handoffState: 'return_unconfirmed', canReturn: true }
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([projection]))
    .mockResolvedValueOnce(Response.json({ reservations: [] }))
  const client = new BookingClient({ kind: 'guest' }, http)
  await expect(client.history('proof')).resolves.toEqual({ reservations: [projection] })
  await expect(client.history('proof')).rejects.toMatchObject({ code: 'invalid_history' })
})

it('uses one scoped resource search with encoded filters per page, never a general endpoint for LINE', async () => {
  const params = { kind: 'venue' as const, from: draft.startsAt, to: draft.endsAt,
    minCapacity: 20, equipment: ['projector', 'audio'] as const, cursor: 'next+/=' }
  const result = { items: [{ ...resource, kind: 'venue', capacity: 30, equipmentCodes: params.equipment }],
    asOf: draft.startsAt, nextCursor: 'page3' }
  const http = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(result))
  const signal = new AbortController().signal
  const runtime = { getSnapshot: () => ({ status: 'authenticated', session: { user: { id: 'owner' } } }),
    getAccessToken: async () => 'fixture' } as unknown as Extract<ConstructorParameters<typeof BookingClient>[0], { kind: 'member' }>['runtime']
  for (const client of [new BookingClient({ kind: 'guest' }, http),
    new BookingClient({ kind: 'member', subject: 'owner', runtime }, http)]) {
    await expect(client.searchResources(params, signal)).resolves.toEqual(result)
    const [path, options] = http.mock.calls.at(-1)!
    const url = new URL(String(path), 'http://localhost')
    expect(url.pathname).toBe('/api/operations/' + (client.identity.kind === 'guest' ? 'booking' : 'me') + '/resource-search')
    expect(Object.fromEntries(url.searchParams)).toEqual({ ...params, minCapacity: '20', equipment: 'projector,audio' })
    expect(options).toMatchObject({ signal, cache: 'no-store', method: 'GET' })
  }
  const line = new BookingClient({ kind: 'liff', profile: 'vehicle', context: 'issued', token: () => 'fixture' }, http)
  await expect(line.searchResources(params, signal)).rejects.toMatchObject({ status: 403 })
  expect(http).toHaveBeenCalledTimes(2)
})

it('rejects broken search projections instead of reporting a successful empty page', async () => {
  const http = vi.fn<typeof fetch>()
  const client = new BookingClient({ kind: 'guest' }, http)
  for (const result of [{ items: null }, { items: [] }, { items: [{}], asOf: draft.endsAt }]) {
    http.mockResolvedValueOnce(Response.json(result))
    await expect(client.searchResources({ kind: 'venue', from: draft.startsAt, to: draft.endsAt }))
      .rejects.toMatchObject({ code: 'invalid_search' })
  }
})

it('never turns a suspended vehicle into free time even with no occupied intervals', async () => {
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ busyIntervals: [], temporaryUnavailable: true }))
  const client = new BookingClient({ kind: 'guest' }, http)
  await expect(client.availability({ ...resource, kind: 'vehicle' }, draft.startsAt, draft.endsAt))
    .rejects.toMatchObject({ status: 409, code: 'vehicle_unavailable' })
})

it('uses server timestamps for suggestions even when the device is days ahead', async () => {
  const http = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json([], { headers: { Date: new Date(draft.startsAt).toUTCString() } }))
    .mockResolvedValueOnce(Response.json({ items: [], asOf: draft.endsAt }))
  const client = new BookingClient({ kind: 'guest' }, http)
  const fast = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2034-01-01T00:00:00Z'))
  try {
    expect(client.serverTime()).toBeUndefined()
    await client.resources()
    expect(Math.abs(client.serverTime()! - Date.parse(draft.startsAt))).toBeLessThan(1000)
    await client.searchResources({ kind: 'venue', from: draft.startsAt, to: draft.endsAt })
    expect(Math.abs(client.serverTime()! - Date.parse(draft.endsAt))).toBeLessThan(1000)
  } finally {
    fast.mockRestore()
  }
})

it.each(['requests', 'reschedule', 'cancel'] as const)(
  'distinguishes a LINE %s receipt failure from a 403 and uses only scoped status reads',
  async action => {
    const http = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: 'booking_result_unknown' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ error: 'forbidden' }, { status: 403 }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ reservations: [] }))
    const client = new BookingClient({ kind: 'liff', profile: 'venue', context: 'issued', token: () => 'fixture' }, http)
    const submit = () => action === 'requests' ? client.reserve(resource, draft, 'original') :
      client.change(row, 'original', undefined, action === 'reschedule' ? draft : undefined)
    await expect(submit()).rejects.toMatchObject({ status: 503, code: 'booking_result_unknown' })
    expect(http).toHaveBeenCalledOnce()
    await expect(submit()).rejects.toMatchObject({ status: 403, code: 'forbidden' })
    await expect(client.history()).rejects.toMatchObject({ code: 'invalid_history' })
    await expect(client.history()).resolves.toEqual({ reservations: [] })
    for (const [i, [url, options]] of http.mock.calls.entries()) {
      expect(url).toBe('/api/line/booking/venue/liff/' + (i < 2 ? action : 'status'))
      const headers = new Headers(options?.headers)
      expect(headers.get('Idempotency-Key')).toBe(i < 2 ? 'original' : null)
      expect(headers.get('X-HHC-Booking-Context')).toBe('issued')
    }
  },
)

it('accepts the Account binding token with only canonical encoded padding on the matching host', async () => {
  const base = 'https://account-test.alive.org.tw/line/bind#token='
  const padded = base + 'A'.repeat(43) + '%3D'
  const send = vi.fn<typeof fetch>()
  const client = new BookingClient({ kind: 'liff', profile: 'vehicle', context: 'issued', token: () => 'fixture' }, send)
  for (const url of [padded, base + 'A'.repeat(43)]) {
    send.mockResolvedValueOnce(Response.json({ bindingUrl: url }))
    await expect(client.bindingUrl()).resolves.toBe(url)
  }
  for (const url of [padded.replace('account-test', 'account'), padded + '%3D', padded + '&evil=1', base + 'abc%3D', padded.replace('/line/bind', '/login')]) {
    send.mockResolvedValueOnce(Response.json({ bindingUrl: url }))
    await expect(client.bindingUrl()).rejects.toMatchObject({status: 502})
  }
})
