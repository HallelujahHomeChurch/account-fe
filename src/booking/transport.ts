import type {
  components,
  operations,
  OperationsAccessSnapshot,
} from '@hallelujahhomechurch/operations-client'
import { occupiedBounds } from './time'
import { accountOrigin } from '../lib/booking-destination'
import type { BrowserAccountAuthRuntime } from '@hallelujahhomechurch/account-client'

export type Mode = 'manual' | 'automatic'
export type Times = { startsAt: string; endsAt: string }
export const equipmentCodes = ['projector', 'microphone', 'display', 'whiteboard', 'audio'] as const
export type Equipment = typeof equipmentCodes[number]
export interface SearchParams {
  kind: 'venue' | 'vehicle'
  from: string
  to: string
  minCapacity?: number
  equipment?: readonly Equipment[]
  cursor?: string
}
interface SearchPage {
  items: Resource[]
  nextCursor?: string
  asOf: string
}
export interface Resource {
  capacity?: number
  equipmentCodes?: string[]
  locationLabel?: string
  usageNotes?: string
  temporaryUnavailable?: boolean
  id?: string
  key: string
  name: string
  photos?: { id: string; url: string }[]
  coverPhotoId?: string | null
  timezone?: string
  kind?: 'vehicle' | 'venue'
  approvalMode?: Mode
  audience?: 'members' | 'church_members' | 'designated' | 'everyone'
  requiresEmailVerification?: boolean
}
export type VehicleReturnInput =
  operations['returnMyVehicleReturn']['requestBody']['content']['application/json']
export interface Reservation extends Times {
  purpose?: string
  createdAt?: string
  resourceKind?: Resource['kind']
  resourceName?: string
  vehicleReturn?: components['schemas']['VehicleReturn']
  id: string
  resourceId?: string
  resourceKey?: string
  version: number
  status: 'requested' | 'approved' | 'rejected' | 'cancelled'
  pendingReschedule?: Times
  reviewDeadline?: string
  reviewOutcome?: 'pending' | 'expired' | 'change_expired'
  availableActions?: string[]
  handoffState?: 'not_due' | 'return_unconfirmed' | 'returned' | 'confirmed_by_staff' | 'issue' | 'resolved'
  canReturn?: boolean
}
export type VehicleWindow = Times & { kind: 'reschedule' | 'overlap' }
interface HistoryPage {
  vehicleWindow?: VehicleWindow
  reservations: Reservation[]
  nextCursor?: string
  resources?: Pick<Resource, 'key' | 'name'>[]
}
export interface Draft extends Times {
  purpose: string
  expectedApprovalMode: Mode
}
export type EmailDraft = Draft & { resourceId?: string; resourceKey: string }
export type Identity =
  | { kind: 'guest' }
  | {
      kind: 'member'
      subject: string
      runtime: BrowserAccountAuthRuntime
      verifiedEmail?: string
    }
  | {
      kind: 'liff'
      profile: 'vehicle' | 'venue'
      context: string
      openBinding?: (url: string) => void
      token: () => string | null
    }

export class BookingError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}
export interface Challenge {
  challengeId: string
  expiresAt: string
}
export interface Proof {
  proof: string
  expiresAt: string
}
type RequestOptions = {
  body?: object
  image?: Blob
  readImage?: boolean
  proof?: string
  key?: string
  version?: number
  signal?: AbortSignal
}
const api = '/api/operations'
const publicApi = api + '/booking'

/** Each instance belongs to a single session. A LINE session never falls back to an Account or visitor endpoint. */
export class BookingClient {
  readonly identity: Identity
  private readonly fetcher: typeof fetch
  private clock?: { timestamp: number; measuredAt: number }

  /** Use only a server clock for calendar suggestions. Writes are always rechecked. */
  serverTime() {
    return this.clock && this.clock.timestamp + (performance.now() - this.clock.measuredAt)
  }
  constructor(identity: Identity, fetcher = globalThis.fetch.bind(globalThis)) {
    this.identity = identity
    this.fetcher = fetcher
  }
  private async request<T>(
    url: string,
    options: RequestOptions = {},
  ): Promise<T> {
    const who = this.identity
    const headers = new Headers({
      Accept: options.readImage ? 'image/*' : 'application/json',
    })
    if (options.image) headers.set('Content-Type', options.image.type)
    if (options.body !== undefined)
      headers.set('Content-Type', 'application/json')
    if (who.kind === 'liff') {
      const token = who.token()
      if (!token) throw new BookingError(401, 'line_login_required')
      headers.set('Authorization', 'Bearer ' + token)
      headers.set('X-HHC-Booking-Context', who.context)
    }
    if (who.kind === 'member') {
      const current = who.runtime.getSnapshot()
      if (
        current.status !== 'authenticated' ||
        current.session.user.id !== who.subject
      )
        throw new BookingError(401, 'session_changed')
      const token = await who.runtime.getAccessToken()
      const live = who.runtime.getSnapshot()
      if (
        !token ||
        live.status !== 'authenticated' ||
        live.session.user.id !== who.subject
      )
        throw new BookingError(401, 'session_changed')
      headers.set('Authorization', 'Bearer ' + token)
    }
    if (options.proof) headers.set('X-HHC-Booking-Proof', options.proof)
    if (options.key) headers.set('Idempotency-Key', options.key)
    if (options.version !== undefined)
      headers.set('If-Match', '"' + options.version + '"')
    const send = () =>
      this.fetcher(url, {
        method: options.body !== undefined || options.image ? 'POST' : 'GET',
        headers,
        cache: 'no-store',
        credentials: who.kind === 'member' ? 'same-origin' : 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        signal: options.signal,
        body:
          options.body === undefined
            ? options.image
            : JSON.stringify(options.body),
      })
    let response = await send()
    if (response.status === 401 && who.kind === 'member') {
      const rejected = headers.get('Authorization')?.slice(7)
      if (rejected) {
        const fresh = await who.runtime.refreshAfterUnauthorized(rejected)
        const live = who.runtime.getSnapshot()
        if (
          fresh &&
          live.status === 'authenticated' &&
          live.session.user.id === who.subject
        ) {
          headers.set('Authorization', 'Bearer ' + fresh)
          response = await send()
        }
      }
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}))
      throw new BookingError(
        response.status,
        String(body.error_code || body.error || 'request_failed'),
      )
    }
    if (!options.readImage && !options.signal?.aborted) {
      const timestamp = Date.parse(response.headers.get('Date') || '')
      if (Number.isFinite(timestamp)) this.clock = { timestamp, measuredAt: performance.now() }
    }
    return (options.readImage ? response.blob() : response.json()) as Promise<T>
  }
  async getMyAccess(signal: AbortSignal) {
    if (this.identity.kind !== 'member') throw new BookingError(401, 'session_changed')
    return this.request<OperationsAccessSnapshot>(api + '/me/access', { signal })
  }
  private linePath(action: string) {
    if (this.identity.kind !== 'liff') throw new Error('LINE context required')
    return '/api/line/booking/' + this.identity.profile + '/liff/' + action
  }
  private resourceBase() {
    return this.identity.kind === 'member'
      ? api + '/me/resources'
      : publicApi + '/resources'
  }
  private reservationBase() {
    return this.identity.kind === 'member'
      ? api + '/me/resource-reservations'
      : publicApi + '/reservations'
  }
  async resources(
    signal?: AbortSignal,
  ): Promise<{ resources: Resource[]; maskedEmail?: string }> {
    const data =
      this.identity.kind === 'liff'
        ? await this.request<{ resources: Resource[]; maskedEmail?: string }>(
            this.linePath('resources'),
            { body: {}, signal },
          )
        : {
            resources: await this.request<Resource[]>(this.resourceBase(), {
              signal,
            }),
          }
    if (
      !Array.isArray(data.resources) ||
      !data.resources.every(
        (r) => r && typeof r.key === 'string' && typeof r.name === 'string',
      )
    )
      throw new BookingError(502, 'invalid_resources')
    return data
  }
  async searchResources(params: SearchParams, signal?: AbortSignal): Promise<SearchPage> {
    if (this.identity.kind === 'liff') throw new BookingError(403, 'personal_page_required')
    const base = this.identity.kind === 'member' ? api + '/me' : publicApi
    const { kind, from, to, minCapacity, equipment, cursor } = params
    const query = new URLSearchParams({ kind, from, to })
    if (minCapacity !== undefined) query.set('minCapacity', String(minCapacity))
    if (equipment?.length) query.set('equipment', equipment.join(','))
    if (cursor) query.set('cursor', cursor)
    const page = await this.request<SearchPage>(base + '/resource-search?' + query, { signal })
    if (!Array.isArray(page?.items) || !page.items.every((item) =>
      item && typeof item.key === 'string' && typeof item.name === 'string' && item.kind === kind &&
      !item.temporaryUnavailable,
    ) || !Number.isFinite(Date.parse(page.asOf)) ||
      (page.nextCursor != null && typeof page.nextCursor !== 'string'))
      throw new BookingError(502, 'invalid_search')
    if (!signal?.aborted) this.clock = { timestamp: Date.parse(page.asOf), measuredAt: performance.now() }
    return page
  }
  async resourcePhoto(resource: Resource, photo: { id: string; url: string }, signal: AbortSignal) {
    const expected = this.resourceBase() + '/' + encodeURIComponent(resource.id || '') + '/photos/' + encodeURIComponent(photo.id)
    if (this.identity.kind === 'liff' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(resource.id ?? '') ||
      !/^[a-f0-9]{32}$/.test(photo.id) || photo.url !== expected)
      throw new BookingError(400, 'invalid_photo_url')
    return this.request<Blob>(expected, { readImage: true, signal })
  }
  async availability(
    resource: Resource,
    from: string,
    to: string,
    signal?: AbortSignal,
  ): Promise<{ busyIntervals: Times[]; maskedEmail?: string }> {
    type Availability = { busyIntervals: Times[]; maskedEmail?: string; temporaryUnavailable?: boolean }
    const result =
      this.identity.kind === 'liff'
        ? await this.request<Availability>(this.linePath('availability'), {
            body: { resourceKey: resource.key, from, to },
            signal,
          })
        : await this.request<Availability>(
            this.resourceBase() +
              '/' +
              encodeURIComponent(resource.key) +
              '/availability?' +
              new URLSearchParams({ from, to }),
            { signal },
          )
    if (result.temporaryUnavailable) throw new BookingError(409, 'vehicle_unavailable')
    if (
      !Array.isArray(result.busyIntervals) ||
      !result.busyIntervals.every((s) => s && occupiedBounds(s))
    )
      throw new BookingError(502, 'invalid_availability')
    return result
  }
  async history(
    proof?: string,
    signal?: AbortSignal,
    cursor?: string,
  ): Promise<HistoryPage> {
    const page = this.identity.kind === 'liff'
      ? await this.request<HistoryPage>(this.linePath('status'), {
          body: cursor ? { cursor } : {},
          signal,
        })
      : { reservations: await this.request<Reservation[]>(this.reservationBase(), { proof, signal }) }
    const reservations = page?.reservations
    if (!Array.isArray(reservations) || !reservations.every((row) =>
      row && typeof row.id === 'string' && occupiedBounds(row) &&
      (row.availableActions === undefined || Array.isArray(row.availableActions)),
    )) throw new BookingError(502, 'invalid_history')
    return page
  }
  emailChallenge(email: string, draft?: EmailDraft): Promise<Challenge> {
    if (this.identity.kind === 'liff') {
      if (!draft) throw new BookingError(400, 'invalid_draft')
      const { resourceKey, purpose, startsAt, endsAt, expectedApprovalMode } =
        draft
      return this.request(this.linePath('email-challenges'), {
        body: { resourceKey, purpose, startsAt, endsAt, expectedApprovalMode },
      })
    }
    if (this.identity.kind === 'member' && !this.identity.verifiedEmail)
      throw new BookingError(403, 'verified_account_email_required')
    const reservation = draft
      ? {
          resourceId: draft.resourceId,
          purpose: draft.purpose,
          startsAt: draft.startsAt,
          endsAt: draft.endsAt,
          expectedApprovalMode: draft.expectedApprovalMode,
        }
      : undefined
    return this.request(this.challengeBase(), {
      body: {
        email:
          this.identity.kind === 'member' ? this.identity.verifiedEmail : email,
        action: draft ? 'reserve' : 'manage',
        ...(reservation ? { reservation } : {}),
      },
    })
  }
  verify(
    challengeId: string,
    code: string,
    draft?: EmailDraft,
  ): Promise<Proof> {
    if (this.identity.kind === 'liff') {
      if (!draft) throw new BookingError(400, 'invalid_draft')
      const { resourceKey, purpose, startsAt, endsAt, expectedApprovalMode } =
        draft
      return this.request(this.linePath('verify-email-challenge'), {
        body: {
          resourceKey,
          purpose,
          startsAt,
          endsAt,
          expectedApprovalMode,
          challengeId,
          code,
        },
      })
    }
    return this.request(
      this.challengeBase() + '/' + encodeURIComponent(challengeId) + '/verify',
      { body: { code } },
    )
  }
  private challengeBase() {
    return this.identity.kind === 'member'
      ? api + '/me/booking-email-challenges'
      : publicApi + '/email-challenges'
  }
  reserve(
    resource: Resource,
    draft: Draft,
    key: string,
    proof?: string,
  ): Promise<Reservation> {
    return this.identity.kind === 'liff'
      ? this.request(this.linePath('requests'), {
          body: {
            resourceKey: resource.key,
            ...draft,
            ...(proof ? { guestProof: proof } : {}),
          },
          key,
        })
      : this.request(this.reservationBase(), {
          body: { resourceId: resource.id, ...draft },
          key,
          proof,
        })
  }
  change(
    row: Reservation,
    key: string,
    proof?: string,
    newTime?: Times & { expectedApprovalMode: Mode },
  ): Promise<Reservation> {
    const action = newTime ? 'reschedule' : 'cancel'
    return this.identity.kind === 'liff'
      ? this.request(this.linePath(action), {
          body: {
            resourceKey: row.resourceKey,
            reservationId: row.id,
            version: row.version,
            ...newTime,
          },
          key,
          proof,
        })
      : this.request(
          this.reservationBase() +
            '/' +
            encodeURIComponent(row.id) +
            '/' +
            action,
          { body: newTime || {}, key, version: row.version, proof },
        )
  }
  private returnPath(id: string, action: 'return' | 'return-photo') {
    if (this.identity.kind === 'liff')
      throw new BookingError(403, 'personal_page_required')
    return this.reservationBase() + '/' + encodeURIComponent(id) + '/' + action
  }
  uploadReturnPhoto(
    id: string,
    image: File,
    proof?: string,
  ): Promise<{ photoId: string }> {
    return this.request(this.returnPath(id, 'return-photo'), { image, proof })
  }
  returnVehicle(
    id: string,
    body: VehicleReturnInput,
    proof?: string,
  ): Promise<Reservation> {
    return this.request(this.returnPath(id, 'return'), { body, proof })
  }
  getReturnPhoto(
    id: string,
    proof?: string,
    signal?: AbortSignal,
  ): Promise<Blob> {
    return this.request(this.returnPath(id, 'return-photo'), {
      readImage: true,
      proof,
      signal,
    })
  }
  async bindingUrl() {
    const { bindingUrl } = await this.request<{ bindingUrl: string }>(
      this.linePath('bind'),
      { body: {} },
    )
    const target = new URL(bindingUrl)
    if (
      target.origin !== accountOrigin() ||
      target.pathname !== '/line/bind' ||
      target.username ||
      target.password ||
      target.search ||
      !/^#token=(?:[A-Za-z0-9_-]+|[A-Za-z0-9_-]{43}%3D)$/.test(target.hash)
    )
      throw new BookingError(502, 'binding_unavailable')
    return target.href
  }
}
