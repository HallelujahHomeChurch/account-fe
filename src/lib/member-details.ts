import { registrationField, type RegistrationField } from './registration-member'
import { isRegistrationUuid } from './registration-companions'
import { memberDeadline } from './member-deadline'
import { CompactEncrypt, compactDecrypt, importJWK, base64url, type JWK } from 'jose'

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
const photoPath = '/member-profile/passport-photo'
export const passportPhotoLimit = 2 * 1024 * 1024
const encodedPhotoLimit = Math.ceil(passportPhotoLimit * 4 / 3)
type Endpoint = '/member-details' | '/member-profile/sections' | typeof photoPath
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const etagPattern = /^"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"$/
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
export type MemberDetails = { familyName: string | null; givenName: string | null; gender: 'male' | 'female' | 'other' | 'prefer_not_to_say' | null; identityDocument: string | null; mobile: string | null }
export type PrivateTransportPath = Endpoint | '/member-details/transport-key'
export type MemberTransportFetch = (path: PrivateTransportPath, init: RequestInit, beforeSend?: () => void) => Promise<Response>
export class MemberDetailsError extends Error {
  readonly code: string
  readonly status: number
  readonly uncertain: boolean
  constructor(code: string, status = 0, uncertain = false) { super('Member details request could not be completed'); this.name = 'MemberDetailsError'; this.code = code; this.status = status; this.uncertain = uncertain }
}
// Only an authenticated envelope can establish a terminal receipt result.
class VerifiedMemberFailure extends MemberDetailsError {}
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function exact(value: unknown, fields: string[]): value is Record<string, unknown> { return object(value) && Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field)) }

async function readBody(response: Response, limit: number) {
  const reader = response.body?.getReader()
  if (!reader) throw new MemberDetailsError('invalid_response')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > limit) { void reader.cancel().catch(() => undefined); throw new MemberDetailsError('invalid_response') }
      chunks.push(value)
    }
    const body = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length }
    return decoder.decode(body)
  } finally { reader.releaseLock() }
}
export function isMemberCsrfFailure(code: string) {
  return ['ACC_AUTH_CSRF_INVALID', 'ACC_CSRF_TOKEN_INVALID', 'ACC_CSRF_TOKEN_MISSING'].includes(code)
}
export async function memberCsrfFailure(response: Response): Promise<string | undefined> {
  if (response.status !== 403 || response.headers.get('content-type')?.split(';')[0] !== 'application/json') return
  try {
    const data: unknown = JSON.parse(await readBody(response, 4096))
    if (object(data) && typeof data.error_code === 'string' && isMemberCsrfFailure(data.error_code)) return data.error_code
  } catch { /* Malformed errors never authorize a retry. */ }
}
export function isMemberDetails(value: unknown): value is MemberDetails {
  if (!exact(value, ['familyName', 'givenName', 'gender', 'identityDocument', 'mobile'])) return false
  return Object.values(value).every(item => item === null || typeof item === 'string') && (value.gender === null || ['male', 'female', 'other', 'prefer_not_to_say'].includes(String(value.gender))) && [value.familyName, value.givenName].every(item => item === null || [...String(item)].length <= 128) && (value.identityDocument === null || /^[A-Z][12][0-9]{8}$/.test(String(value.identityDocument))) && (value.mobile === null || /^\+[1-9][0-9]{1,14}$/.test(String(value.mobile)))
}

// The issuer rounds down to seconds. Use the lower bound for issuedAt and
// the full RTT plus rounding uncertainty when deciding if a key is still usable.
export function readMemberClock(response: Response, startedMs: number, receivedMs: number) {
  const raw = response.headers.get('X-HHC-Member-Server-Time')
  if (raw === null) {
    return { issuedAt: Math.floor(Date.now()/1000), remainingMs: (expires: number) => expires * 1000 - Date.now(), check(expires: number) {
      const now = Math.floor(Date.now()/1000)
      if (now >= expires) throw new MemberDetailsError('expired')
      return now
    } }
  }
  if (!/^[1-9]\d{0,11}$/.test(raw) || receivedMs < startedMs) throw new MemberDetailsError('invalid_response')
  const issuedAt = Number(raw)
  const wall = Date.now()
  const remainingMs = (expires: number) => (expires - issuedAt - 1) * 1000 - (receivedMs - startedMs)
    - Math.max(performance.now() - receivedMs, Date.now() - wall, 0)
  return { issuedAt, remainingMs, check(expires: number) {
    const elapsed = Math.max(performance.now() - receivedMs, Date.now() - wall, 0)
    const latest = issuedAt + 1 + Math.floor((receivedMs - startedMs + elapsed)/1000)
    if (latest >= expires) throw new MemberDetailsError('expired')
    return issuedAt + Math.floor(elapsed/1000)
  } }
}

// Keys and plaintext are scoped to one request. No persistent cache, blind write
// retry or reuse of a response key; reconcile via a fresh read or the original section receipt.
class MemberTransport {
  private readonly send: MemberTransportFetch
  private readonly subject: string
  protected sessionId: string | null = null
  onDispatch?:()=>void
  get binding() { return this.sessionId }

  async sameSession(signal: AbortSignal) {
    if (!this.binding) return false
    return memberDeadline(signal, async scoped => {
      const response = await this.send('/member-details/transport-key', { method: 'GET', signal: scoped, cache: 'no-store' })
      if (!response.ok) return false
      const current: unknown = JSON.parse(await readBody(response, 4096))
      return object(current) && current.subject === this.subject && current.sessionId === this.binding
    })
  }
  constructor(send: MemberTransportFetch, subject: string) { this.send = send; this.subject = subject }
  protected async request(method: Method, payload: unknown, etag: string | null, signal: AbortSignal, endpoint: Endpoint = '/member-details', operation = crypto.randomUUID(), markSent?: () => void) {
    const write = method === 'PUT' || method === 'DELETE'
    let sent = false
    const dispatch = () => {
      if (write) this.onDispatch?.()
      sent = true
      markSent?.()
    }
    return memberDeadline(signal, scoped => this.exchange(method,payload,etag,scoped,dispatch,endpoint,operation),
      () => new MemberDetailsError('timeout', 0, sent && write),
      endpoint === photoPath && object(payload) && payload.action === 'upload' ? 35_000 : undefined)
  }
  private async exchange(method: Method, payload: unknown, etag: string | null, signal: AbortSignal, dispatch: () => void, endpoint: Endpoint, operation: string) {
    const write = method === 'PUT' || method === 'DELETE'
    const useBody = method === 'PUT' || method === 'POST'
    const requestPath = '/api/account/v1' + endpoint
    let sent = false
    const responseKey = crypto.getRandomValues(new Uint8Array(32))
    try {
      signal.throwIfAborted()
      if (etag !== null && !etagPattern.test(etag) || method === 'DELETE' && etag === null) throw new MemberDetailsError('invalid_precondition')
      const started = performance.now()
      const bootstrapResponse = await this.send('/member-details/transport-key', { method: 'GET', signal, cache: 'no-store' })
      if (!bootstrapResponse.ok) throw new MemberDetailsError('unavailable', bootstrapResponse.status)
      const bootstrap: unknown = JSON.parse(await readBody(bootstrapResponse, 4096))
      const clock = readMemberClock(bootstrapResponse, started, performance.now())
      const now = clock.issuedAt
      if (!exact(bootstrap, ['version', 'subject', 'sessionId', 'keyId', 'publicJwk', 'expiresAt']) || bootstrap.version !== 1 || bootstrap.subject !== this.subject || typeof bootstrap.sessionId !== 'string' || !/^[0-9a-f]{64}$/.test(bootstrap.sessionId) || typeof bootstrap.keyId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(bootstrap.keyId) || !Number.isSafeInteger(bootstrap.expiresAt) || Number(bootstrap.expiresAt) <= now || Number(bootstrap.expiresAt) > now + 120 || !exact(bootstrap.publicJwk, ['kty', 'n', 'e', 'alg', 'kid', 'use']) || bootstrap.publicJwk.kty !== 'RSA' || bootstrap.publicJwk.e !== 'AQAB' || bootstrap.publicJwk.alg !== 'RSA-OAEP-256' || bootstrap.publicJwk.kid !== bootstrap.keyId || bootstrap.publicJwk.use !== 'enc' || typeof bootstrap.publicJwk.n !== 'string' || !/^[A-Za-z0-9_-]{512}$/.test(bootstrap.publicJwk.n)) throw new MemberDetailsError('invalid_response')
      if ((write || (method === 'POST' && this.sessionId !== null)) && this.sessionId !== bootstrap.sessionId) throw new MemberDetailsError('session_changed', 401)
      const key = await importJWK(bootstrap.publicJwk as JWK, 'RSA-OAEP-256')
      const precondition = !write ? null : etag === null ? { ifNoneMatch: '*' } : { ifMatch: etag.slice(1, -1) }
      const request = { version: 1, subject: this.subject, sessionId: bootstrap.sessionId, method, path: requestPath, operationId: `${now}.${operation}`, messageId: crypto.randomUUID(), issuedAt: now, expiresAt: Math.min(now + 120, Number(bootstrap.expiresAt)), precondition, responseKey: base64url.encode(responseKey), payload }
      const wire = await new CompactEncrypt(encoder.encode(JSON.stringify(request))).setProtectedHeader({ alg: 'RSA-OAEP-256', enc: 'A256GCM', typ: 'hhc-member-request+jwe', kid: bootstrap.keyId }).encrypt(key)
      const headers: Record<string, string> = { accept: 'application/jose' }
      if (useBody) headers['Content-Type'] = 'application/jose'
      else headers['X-HHC-Member-Envelope'] = wire
      if (write) headers[etag === null ? 'If-None-Match' : 'If-Match'] = etag ?? '*'
      // CSRF preparation can itself fail or outlive the envelope. Mark a
      // write uncertain only once the transport is about to call fetch.
      const beforeSend = () => {
        signal.throwIfAborted()
        clock.check(request.expiresAt)
        dispatch()
        sent = true
      }
      const response = await this.send(endpoint, { method, headers, body: useBody ? wire : undefined, signal, cache: 'no-store' }, beforeSend)
      signal.throwIfAborted()
      // Only a successful photo preview can contain image bytes. Allow for
      // both the embedded base64url and the outer compact JWE encoding.
      const preview = endpoint === photoPath && object(payload) && payload.action === 'preview' && response.status === 200
      const plaintextLimit = 8192 + (preview ? encodedPhotoLimit : 0)
      const body = await readBody(response, 16384 + (preview ? Math.ceil(encodedPhotoLimit * 4 / 3) : 0))
      if (response.headers.get('content-type')?.split(';')[0] !== 'application/jose') {
        if (response.ok) throw new MemberDetailsError('invalid_response', 0, write)
        let code = 'unavailable'
        try { const data: unknown = JSON.parse(body); if (object(data) && typeof data.error_code === 'string' && isMemberCsrfFailure(data.error_code) && response.status === 403) code = data.error_code } catch { /* Only allowlisted error codes leave this boundary. */ }
        throw new MemberDetailsError(code, response.status, response.status >= 500 && write)
      }
      const { plaintext, protectedHeader } = await compactDecrypt(body, responseKey, { keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'] })
      if (!exact(protectedHeader, ['alg', 'enc', 'typ']) || protectedHeader.typ !== 'hhc-member-response+jwe' || plaintext.length > plaintextLimit) throw new MemberDetailsError('invalid_response', 0, write)
      let decoded: unknown
      try { decoded = JSON.parse(decoder.decode(plaintext)) } finally { plaintext.fill(0) }
      const nowResponse = clock.check(request.expiresAt)
      if (!exact(decoded, ['version', 'subject', 'sessionId', 'operationId', 'messageId', 'method', 'path', 'status', 'etag', 'issuedAt', 'expiresAt', 'payload']) || decoded.version !== 1 || decoded.subject !== request.subject || decoded.sessionId !== request.sessionId || decoded.operationId !== request.operationId || decoded.messageId !== request.messageId || !uuid.test(String(decoded.messageId)) || decoded.method !== method || decoded.path !== requestPath || decoded.status !== response.status || decoded.etag !== (response.headers.get('ETag') ?? '') || !Number.isSafeInteger(decoded.issuedAt) || !Number.isSafeInteger(decoded.expiresAt) || Number(decoded.issuedAt) < nowResponse - 150 || Number(decoded.issuedAt) > nowResponse + 30 || Number(decoded.expiresAt) <= Number(decoded.issuedAt) || Number(decoded.expiresAt) > Number(decoded.issuedAt) + 120 || Number(decoded.expiresAt) > request.expiresAt || Number(decoded.expiresAt) <= nowResponse || request.expiresAt <= nowResponse) throw new MemberDetailsError('invalid_response', 0, write)
      clock.check(Number(decoded.expiresAt))
      signal.throwIfAborted()
      if (!response.ok) {
        if (!exact(decoded.payload, ['error_code']) || typeof decoded.payload.error_code !== 'string' || !/^ACC_[A-Z_]+$/.test(decoded.payload.error_code)) throw new MemberDetailsError('invalid_response', 0, write)
        const postWriteCheck = endpoint === '/member-profile/sections' && (response.status === 401 || response.status === 403)
        throw new VerifiedMemberFailure(decoded.payload.error_code, response.status, write && (response.status >= 500 || postWriteCheck))
      }
      const version = response.headers.get('ETag')
      if (version !== null && !etagPattern.test(version)) throw new MemberDetailsError('invalid_response', 0, write)
      return { payload: decoded.payload, etag: version, sessionId: bootstrap.sessionId, serverTime: nowResponse, remainingMs: clock.remainingMs, status: response.status }
    } catch (error) {
      if (signal.aborted) throw signal.reason
      if (error instanceof MemberDetailsError) throw sent && write && error.status === 0 ? new MemberDetailsError(error.code, 0, true) : error
      throw new MemberDetailsError('unavailable', 0, sent && write)
    } finally { responseKey.fill(0) }
  }
}

export class MemberDetailsClient extends MemberTransport {
  async load(signal: AbortSignal): Promise<{ details: MemberDetails | null; etag: string | null }> {
    const result = await this.request('GET', null, null, signal)
    if (!exact(result.payload, ['details']) || (result.payload.details !== null && !isMemberDetails(result.payload.details)) || (result.payload.details === null ? result.etag !== null : result.etag === null)) throw new MemberDetailsError('invalid_response')
    signal.throwIfAborted()
    this.sessionId = result.sessionId
    return { details: result.payload.details as MemberDetails | null, etag: result.etag }
  }
  async save(details: MemberDetails, etag: string | null, signal: AbortSignal) {
    if (!isMemberDetails(details)) throw new MemberDetailsError('ACC_MEMBER_DETAILS_INVALID', 400)
    const result = await this.request('PUT', details, etag, signal)
    if (!exact(result.payload, ['saved']) || result.payload.saved !== true || result.etag === null) throw new MemberDetailsError('invalid_response', 0, true)
    return result.etag
  }
  async remove(etag: string, signal: AbortSignal) {
    const result = await this.request('DELETE', null, etag, signal)
    if (!exact(result.payload, ['deleted']) || result.payload.deleted !== true || result.etag !== null) throw new MemberDetailsError('invalid_response', 0, true)
  }
}

export const sectionFields = {
  travel: ['passportFamilyName', 'passportGivenName', 'nationality', 'passportNumber', 'passportExpiry', 'issuingCountry'],
  additional: ['birthDate', 'address'],
  emergency: ['emergencyName', 'emergencyMobile', 'emergencyRelationship'],
  dependent_basic: ['familyName', 'givenName', 'mobile', 'gender'],
}
// Only the owner editor may request the alias. Registration and the pilot keep their field sets.
export const selfEmergencyFields = [...sectionFields.emergency, 'emergencyLinkId']
export const selfTravelFields = [...sectionFields.travel, 'passportAlias']
const sectionsPath = '/member-profile/sections'
export type MemberSectionScope = { subjectId: string; section: keyof typeof sectionFields } & (
  { purpose: 'registration'; eventId: string; eventVersion: string } | { purpose: 'member_edit' }
)
type SectionReceipt = { operationId: string; version: string; expiresAt: number }

function receipt(result: { payload: unknown; etag: string | null; serverTime: number }, id: string): SectionReceipt {
  const data = result.payload
  if (!exact(data, ['operationId', 'version', 'expiresAt']) || data.operationId !== id ||
    typeof data.version !== 'string' || result.etag !== `"${data.version}"` ||
    !Number.isSafeInteger(data.expiresAt) || Number(data.expiresAt) <= result.serverTime) {
    throw new MemberDetailsError('invalid_response', 0, true)
  }
  return { operationId: id, version: data.version, expiresAt: Number(data.expiresAt) }
}

export type AnnualGuestConsent=AnnualDependent & {choice:'independent'|'office'|'contact'|'pending';passport?:EventPassport}
function annualPayload(submission:{subjects:string[]},choice:AnnualGuestConsent['choice'],basicVersion:string,additionalVersion:string,
  travelVersion:string|undefined,guests:readonly AnnualGuestConsent[],passport:EventPassport|undefined,code:string,resume:boolean){
    const subjectId=submission.subjects[0]
    const person={subjectId,kind:'self',choice}
    const submit={...person,basicVersion,additionalVersion,useContact:true,delegateToOffice:choice==='office'||choice==='pending',...(travelVersion?{travelVersion}:passport?{passport}:{})}
    const party=guests.map(({subjectId,kind,choice})=>({subjectId,kind,choice}))
    const approvals=guests.map(({basicVersion,additionalVersion,passport},index)=>({...party[index],basicVersion,additionalVersion,...(passport?{passport}:{}),
      useContact:true,useApplicantContact:true,delegateToOffice:party[index].choice==='pending'||party[index].choice==='office'}))
      return {purpose:'member_edit',submission,
        ...(resume ? {action:'annual_resume',participants:[person,...party]} : {action:'annual_authorize',participants:[submit,...approvals],...factor('member_edit',code)})}

}
export function annualExcess(submission:{subjects:string[]},choice:AnnualGuestConsent['choice'],basicVersion:string,additionalVersion:string,
  travelVersion:string|undefined,guests:readonly AnnualGuestConsent[],passport:EventPassport|undefined){
  const payload=annualPayload(submission,choice,basicVersion,additionalVersion,travelVersion,guests,passport,'000000',false)
  return encoder.encode(JSON.stringify(payload)).byteLength-7168
}

export type EventPassport=Record<string,string>
function validEventPassport(v:unknown): v is EventPassport {
  return exact(v,['passportFamilyName','passportGivenName','passportNumber','passportExpiry','nationality','issuingCountry']) &&
    Object.values(v).every(x=>typeof x==='string' && x.length>0 && x===x.trim())
}

export type AnnualDependent = {subjectId:string; kind:'child'|'elder';name:string;basicVersion:string;additionalVersion:string}
function annualDependents(raw:unknown,self:string) {
  if(!Array.isArray(raw)||raw.length>99) throw new MemberDetailsError('invalid_response')
  const seen=new Set([self])
  return raw.map((item):AnnualDependent=>{
    if(!exact(item,['subjectId','kind','name','basicVersion','additionalVersion']) ||
      !isRegistrationUuid(item.subjectId) || seen.has(item.subjectId as string) ||
      (item.kind!=='child' && item.kind!=='elder') || typeof item.name!=='string' || !item.name.trim() ||
      !isRegistrationUuid(item.basicVersion) || !isRegistrationUuid(item.additionalVersion)) throw new MemberDetailsError('invalid_response')
    seen.add(item.subjectId as string)
    return item as AnnualDependent
  })
}

export type ProfileSubject = { subjectId: string; kind: 'self' | 'child' | 'elder' }

function factor(purpose: MemberSectionScope['purpose'], mfaCode?: string | null) {
  if (purpose !== 'member_edit' || mfaCode === null) return {}
  if (!mfaCode || !/^[0-9]{6}$/.test(mfaCode)) throw new MemberDetailsError('factor_required')
  return { mfaCode }
}

export type RegistrationReviewScope = {
  subjectId: string
  eventId: string
  eventVersion: string
  programRevision: string
  surfaceRevision: string
}

const ticketFields = ['passportFamilyName','passportGivenName','passportNumber','passportExpiry','issuingCountry','nationality']
export type AnnualAmendment = {revision:string; code:string; delegateToOffice:true} & (
  {travelVersion:string; passport?:never} | {passport:Record<string,string>; travelVersion?:never}
)
export type AnnualTicketStatus = {participant?:string;entryId:string;revision:string;state:'missing'|'review'|'ready';until:string}

export class MemberSubjectClient extends MemberTransport {
  private self?: string

  // Discovery binds the current session to a single self reference, never
  // to a dependent. Revealing requested fields still requires a fresh code.
  async registrationSubjects(signal: AbortSignal): Promise<ProfileSubject[]> {
    this.self = undefined
    this.sessionId = null
    const { payload, etag, sessionId } = await this.request('POST', {
      purpose: 'member_edit', action: 'subjects',
    }, null, signal, sectionsPath)
    signal.throwIfAborted()
    if (etag !== null || !exact(payload, ['subjects']) || !Array.isArray(payload.subjects) ||
      payload.subjects.length !== 1) throw new MemberDetailsError('invalid_response')
    const row: unknown = payload.subjects[0]
    if (!exact(row, ['subjectId', 'kind']) || row.kind !== 'self' ||
      typeof row.subjectId !== 'string' || !uuid.test(row.subjectId)) throw new MemberDetailsError('invalid_response')
    this.sessionId = sessionId
    this.self = row.subjectId
    return [{subjectId: row.subjectId, kind: 'self'}]
  }

  async annualTicket(eventId: string, entryId: string, signal: AbortSignal,
    amendment?: AnnualAmendment, dependent?: string): Promise<AnnualTicketStatus> {
    const subjectId = dependent ?? this.self
    const pinned = this.self
    const manual = amendment?.passport
    if (!this.binding || !pinned || !subjectId || !isRegistrationUuid(eventId) || !isRegistrationUuid(entryId) ||
      (dependent !== undefined && (!isRegistrationUuid(dependent) || dependent === pinned || (amendment && !manual))) ||
      (amendment && (!isRegistrationUuid(amendment.revision) || amendment.delegateToOffice !== true ||
        (manual ? amendment.travelVersion !== undefined || !exact(manual, ticketFields) ||
          ticketFields.some(k => typeof manual[k] !== 'string' || !manual[k].trim()) : !isRegistrationUuid(amendment.travelVersion))))) {
      throw new MemberDetailsError('invalid_scope')
    }
    const action = amendment ? {
      ...factor('member_edit', amendment.code), revision: amendment.revision, delegateToOffice: true,
      ...(manual ? {action:'annual_ticket_manual',passport:manual} : {action:'annual_ticket_amend',travelVersion:amendment.travelVersion}),
    } : { action: 'annual_ticket_status' }
    const result = await this.request('POST', { purpose: 'member_edit', subjectId, eventId, entryId, ...action }, null, signal, sectionsPath)
    signal.throwIfAborted()
    const data = result.payload
    if (result.status !== 200 || result.sessionId !== this.binding || this.self !== pinned || result.etag !== null ||
      !exact(data, ['entryId', 'revision', 'state', 'until', ...(dependent ? ['participant'] : [])]) ||
      (dependent && (typeof data.participant !== 'string' || !data.participant.trim() || data.participant.length>768)) || data.entryId !== entryId || !isRegistrationUuid(data.revision) ||
      typeof data.until !== 'string' || !Number.isFinite(Date.parse(data.until)) ||
      (data.state !== 'missing' && data.state !== 'review' && data.state !== 'ready') ||
      (amendment && (data.state !== 'review' || data.revision === amendment.revision))) {
      throw new MemberDetailsError('invalid_response')
    }
    return { entryId, revision: data.revision, state: data.state, until: data.until, ...(dependent ? {participant: String(data.participant)} : {}) }
  }

  async reviewRegistration(scope: RegistrationReviewScope, fields: readonly RegistrationField[], code: string, signal: AbortSignal, annual=false, household=false) {
    const { subjectId, eventId, eventVersion, programRevision, surfaceRevision } = scope
    const requested = [...fields]
    if ((household && !annual) || !this.binding || !this.self || subjectId !== this.self ||
      ![eventId, eventVersion, programRevision, surfaceRevision].every(isRegistrationUuid) || !requested.length ||
      !requested.every((field, index) => registrationField(field) && (!index || requested[index - 1] < field))) {
      throw new MemberDetailsError('invalid_scope')
    }
    const result = await this.request('POST', {
      purpose: 'member_edit', ...(household ? {includeDependents:true}:{}), action: annual ? 'annual_review' : 'review_registration', display: true, ...factor('member_edit', code),
      subjectId, eventId, eventVersion, programRevision, surfaceRevision, fields: requested,
    }, null, signal, sectionsPath)
    signal.throwIfAborted()
    const data = result.payload
    if (result.status !== 200 || result.sessionId !== this.binding || this.self !== subjectId || result.etag !== null ||
      !exact(data, ['available', 'expiresAt', 'values', ...(household ? ['dependents']:[]), ...(annual && object(data) ? ['basicVersion','additionalVersion'].filter(k=>Object.hasOwn(data,k)):[])]) ||
      (annual && (('basicVersion' in data && !isRegistrationUuid(data.basicVersion)) || ('additionalVersion' in data && !isRegistrationUuid(data.additionalVersion)))) || !Number.isSafeInteger(data.expiresAt) ||
      Number(data.expiresAt) > result.serverTime + 180 || !Array.isArray(data.available) ||
      !data.available.every((field, index, list) => registrationField(field) && requested.includes(field) &&
        (!index || list[index - 1] < field))) throw new MemberDetailsError('invalid_response')
    const values = data.values
    if (!exact(values, data.available) || Object.values(values).some(value =>
      typeof value !== 'string' || !value.trim() || value.length > 512)) throw new MemberDetailsError('invalid_response')
    const remainingMs = result.remainingMs.bind(undefined, Number(data.expiresAt))
    if (remainingMs() <= 0) throw new MemberDetailsError('expired')
    return { ...(household?{dependents:annualDependents(data.dependents,subjectId)}:{}), ...(annual ? {basicVersion:data.basicVersion as string|undefined,additionalVersion:data.additionalVersion as string|undefined}:{}), available: data.available as RegistrationField[], values: values as Partial<Record<RegistrationField, string>>, remainingMs }
  }

  async authorizeAnnual(submission:{mode:'live';operationId:string;subjects:string[];eventId:string;eventVersion:string;application:unknown},
    choice:'office'|'pending'|'independent'|'contact', basicVersion:string, additionalVersion:string, travelVersion:string|undefined, code:string, signal:AbortSignal,
    guests:readonly (AnnualDependent & {choice:'pending'|'independent'|'contact'|'office';passport?:EventPassport})[]=[],passport?:EventPassport) {
    const subjectId=this.self
    if (!this.binding || !subjectId || submission.mode!=='live' || submission.subjects.length!==guests.length+1 || submission.subjects[0]!==subjectId ||
      new Set(submission.subjects).size!==submission.subjects.length ||
      guests.some((g,n)=>g.subjectId!==submission.subjects[n+1] || ![g.subjectId,g.basicVersion,g.additionalVersion].every(isRegistrationUuid) ||
        !['child','elder'].includes(g.kind) || !['pending','independent','contact','office'].includes(g.choice) ||
        (g.choice==='office' ? !validEventPassport(g.passport) : g.passport!==undefined)) ||
      ![basicVersion,additionalVersion,submission.operationId,submission.eventId,submission.eventVersion].every(isRegistrationUuid) ||
      (choice==='office' ? (passport===undefined ? !isRegistrationUuid(travelVersion) : travelVersion!==undefined || !validEventPassport(passport))
        : travelVersion!==undefined || passport!==undefined)) throw new MemberDetailsError('invalid_scope')
    let dispatched=false
    const request = async (resume:boolean) => {
      const payload=annualPayload(submission,choice,basicVersion,additionalVersion,travelVersion,guests,passport,code,resume)
      if(encoder.encode(JSON.stringify(payload)).byteLength>7168) throw new MemberDetailsError('annual_too_large',413)
      const result=await this.request('POST',payload, null,signal,sectionsPath,crypto.randomUUID(),()=>{dispatched=true})
      signal.throwIfAborted()
      const data=result.payload
      if(result.status!==200||result.sessionId!==this.binding||subjectId!==this.self||result.etag!==null||
        !exact(data,['operationId','expiresAt'])||data.operationId!==submission.operationId||!Number.isSafeInteger(data.expiresAt)||
        Number(data.expiresAt)>result.serverTime+180||result.remainingMs(Number(data.expiresAt))<=0)throw new MemberDetailsError('invalid_response')
    }
    try { await request(false) } catch(error) {
      if(signal.aborted || !dispatched || !(error instanceof MemberDetailsError) || (error.status!==0 && error.status<500)) throw error
      await request(true)
    }
  }

  async subjects(code: string | null, signal: AbortSignal, expectedSession?: string): Promise<ProfileSubject[]> {
    this.self = undefined
    if (code === null && !expectedSession) throw new MemberDetailsError('session_required')
    this.sessionId = expectedSession ?? null
    const { payload, etag, sessionId } = await this.request('POST', {
      purpose: 'member_edit', action: 'subjects', ...factor('member_edit', code),
    }, null, signal, sectionsPath)
    signal.throwIfAborted()
    if (etag !== null || !exact(payload, ['subjects']) || !Array.isArray(payload.subjects) || !payload.subjects.length) {
      throw new MemberDetailsError('invalid_response')
    }
    this.sessionId = sessionId
    const seen = new Set<string>()
    const rows = payload.subjects.map((row, index) => {
      if (!exact(row, ['subjectId', 'kind']) || typeof row.subjectId !== 'string' || !uuid.test(row.subjectId)
        || seen.has(row.subjectId) || (index === 0 ? row.kind !== 'self' : row.kind !== 'child' && row.kind !== 'elder')) {
        throw new MemberDetailsError('invalid_response')
      }
      seen.add(row.subjectId)
      return row as ProfileSubject
    })
    this.self = rows[0].subjectId
    return rows
  }
}

// Each editor owns one immutable purpose, subject and section. Only the last
// validated read can authorize a patch. Never keep plaintext for a retry.
export class MemberSectionClient extends MemberTransport {
  private readonly scope: MemberSectionScope
  private loaded?: { fields: readonly string[]; etag: string | null }
  private pending?: string
  private busy = false

  constructor(send: MemberTransportFetch, subject: string, scope: MemberSectionScope, expectedSession?: string) {
    super(send, subject)
    const registration = scope.purpose === 'registration'
    if (!Object.hasOwn(sectionFields, scope.section) || !uuid.test(scope.subjectId) ||
      (registration ? !uuid.test(scope.eventId) || !uuid.test(scope.eventVersion) : scope.purpose !== 'member_edit') ||
      !exact(scope, ['purpose', 'subjectId', 'section', ...(registration ? ['eventId', 'eventVersion'] : [])])) {
      throw new MemberDetailsError('invalid_scope')
    }
    this.scope = Object.freeze({ ...scope })
    this.sessionId = expectedSession ?? null
  }

  async read(fields: readonly string[], signal: AbortSignal, code?: string | null) {
    const keys = [...fields]
    if (this.busy || this.pending || !keys.length || new Set(keys).size !== keys.length ||
      !keys.every(k => sectionFields[this.scope.section].includes(k) ||
        (this.scope.section === 'emergency' && this.scope.purpose === 'member_edit' && k === 'emergencyLinkId') ||
        (this.scope.section === 'travel' && this.scope.purpose === 'member_edit' && selfTravelFields.includes(k)))) throw new MemberDetailsError('invalid_read')
    this.loaded = undefined
    this.busy = true
    try {
      const result = await this.request('POST', { ...this.scope, ...factor(this.scope.purpose, code), fields: keys }, null, signal, sectionsPath)
      const values = result.payload
      if (object(values) && 'emergencyLinkId' in values &&
        (Object.keys(values).length !== 1 || typeof values.emergencyLinkId !== 'string' ||
          (values.emergencyLinkId !== 'unavailable' && !uuid.test(values.emergencyLinkId)))) throw new MemberDetailsError('invalid_response')
      if (!object(values) || (result.etag === null && Object.keys(values).length) ||
        Object.entries(values).some(([k, v]) => !keys.includes(k) || typeof v !== 'string' || !v.trim())) {
        throw new MemberDetailsError('invalid_response')
      }
      signal.throwIfAborted()
      this.sessionId = result.sessionId
      this.loaded = { fields: keys, etag: result.etag }
      return { values: values as Record<string, string>, etag: result.etag }
    } finally { this.busy = false }
  }

  async patch(changes: Record<string, string | null>, etag: string | null, signal: AbortSignal, code?: string | null) {
    const patch = { ...changes }
    const loaded = this.loaded
    if (this.busy || this.pending || !loaded || loaded.etag !== etag || !Object.keys(patch).length ||
      Object.entries(patch).some(([k, v]) => !loaded.fields.includes(k) ||
        (v !== null && (typeof v !== 'string' || !v.trim())))) throw new MemberDetailsError('invalid_patch')
    const id = crypto.randomUUID()
    this.busy = true
    this.loaded = undefined
    let sent = false
    try {
      const result = await this.request('PUT', { ...this.scope, ...factor(this.scope.purpose, code), patch }, etag, signal, sectionsPath, id, () => {
        sent = true
        this.pending = id
      })
      const saved = receipt(result, id)
      this.pending = undefined
      return saved
    } catch (error) {
      if (sent && signal.aborted) throw new MemberDetailsError('aborted', 0, true)
      if (error instanceof MemberDetailsError && !error.uncertain) this.pending = undefined
      throw error
    } finally { this.busy = false }
  }

  get hasPendingWrite() { return this.pending !== undefined }

  async reconcile(signal: AbortSignal, code?: string | null) {
    const id = this.pending
    if (!id || this.busy) throw new MemberDetailsError('no_pending_write')
    this.busy = true
    try {
      const result = await this.request('POST', { ...this.scope, ...factor(this.scope.purpose, code), receiptId: id }, null, signal, sectionsPath)
      const saved = receipt(result, id)
      this.pending = undefined
      return saved
    } catch (error) {
      if (error instanceof VerifiedMemberFailure &&
        ((error.status === 412 && error.code === 'ACC_MEMBER_DETAILS_CONFLICT') ||
         (error.status === 400 && error.code === 'ACC_MEMBER_DETAILS_INVALID'))) {
        this.pending = undefined
      }
      throw error
    } finally { this.busy = false }
  }
}

type PhotoStatus = { version: string; expiresAt?: number; remainingMs?: () => number }
export type PhotoAction = 'status' | 'preview' | 'upload' | 'delete'

export function validPhotoFile(file: File) {
  return file.size > 0 && file.size <= passportPhotoLimit && ['image/jpeg', 'image/png'].includes(file.type)
}

async function encodePhoto(file: File, signal: AbortSignal) {
  if (!validPhotoFile(file)) throw new MemberDetailsError('invalid_file')
  const bytes = new Uint8Array(await file.arrayBuffer())
  try {
    signal.throwIfAborted()
    const signature = file.type === 'image/jpeg' ? [255, 216, 255] : [137, 80, 78, 71, 13, 10, 26, 10]
    if (bytes.length !== file.size || !signature.every((v, i) => bytes[i] === v)) throw new MemberDetailsError('invalid_file')
    return base64url.encode(bytes)
  } finally { bytes.fill(0) }
}

function decodePreview(value: unknown) {
  if (typeof value !== 'string' || value.length > encodedPhotoLimit || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new MemberDetailsError('invalid_response')
  }
  const bytes = base64url.decode(value)
  try {
    if (bytes.length > passportPhotoLimit || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 ||
      bytes.at(-2) !== 255 || bytes.at(-1) !== 217 || base64url.encode(bytes) !== value) {
      throw new MemberDetailsError('invalid_response')
    }
    return new Blob([bytes.slice()], { type: 'image/jpeg' })
  } finally { bytes.fill(0) }
}

// The directory unlock pins the owner session before even the first status
// request. A failed or interrupted action always requires a new status check.
export class PassportPhotoClient extends MemberTransport {
  private readonly subjectId: string
  private current?: PhotoStatus
  private busy = false

  constructor(send: MemberTransportFetch, owner: string, person: ProfileSubject, binding: string | null) {
    super(send, owner)
    if (!binding || !uuid.test(person.subjectId) || !['self', 'child', 'elder'].includes(person.kind)) {
      throw new MemberDetailsError('invalid_scope')
    }
    this.sessionId = binding
    this.subjectId = person.subjectId
  }

  get status() {
    if (this.current?.remainingMs && this.current.remainingMs() <= 0) return undefined
    return this.current
  }

  async perform(action: PhotoAction, code: string | null, signal: AbortSignal, file?: File) {
    const prior = this.status
    if (this.busy || (action !== 'status' && !prior) ||
        ((action === 'preview' || action === 'delete') && !prior?.expiresAt) ||
        (action === 'upload') !== !!file) throw new MemberDetailsError('invalid_action')
    const verification = factor('member_edit', code)
    this.current = undefined
    this.busy = true
    try {
      const result = await this.request('POST', {
        purpose: 'member_edit', subjectId: this.subjectId, action, ...verification,
        ...(action !== 'status' && { version: prior?.version }),
        ...(file && { imageBase64: await encodePhoto(file, signal) }),
      }, null, signal, photoPath)
      signal.throwIfAborted()
      const data = result.payload
      if (result.status !== 200 || !object(data) || typeof data.present !== 'boolean' ||
          !exact(data, ['version', 'present', ...(data.present ? ['expiresAt'] : []), ...(action === 'preview' ? ['imageBase64'] : [])]) ||
          typeof data.version !== 'string' || result.etag !== '"' + data.version + '"' ||
          (data.present && (!Number.isSafeInteger(data.expiresAt) || Number(data.expiresAt) <= result.serverTime || Number(data.expiresAt) > 8640000000000)) ||
          (action === 'preview' && (!data.present || data.version !== prior?.version)) ||
          ((action === 'upload' || action === 'delete') && (data.present !== (action === 'upload') || data.version === prior?.version))) {
        throw new MemberDetailsError('invalid_response')
      }
      const preview = action === 'preview' ? decodePreview(data.imageBase64) : undefined
      const expiresAt = data.present ? Number(data.expiresAt) : undefined
      // The retained clock must not capture the decrypted response or its image.
      const remainingMs = expiresAt ? result.remainingMs.bind(undefined, expiresAt) : undefined
      const lifetimeMs = Math.floor(Math.min(30_000, remainingMs?.() ?? 0))
      if (expiresAt && lifetimeMs <= 0) throw new MemberDetailsError('expired')
      this.current = Object.freeze({ version: data.version, expiresAt, remainingMs })
      if (preview && expiresAt) return { preview, lifetimeMs }
    } finally { this.busy = false }
  }
}

// Keep identity and contact data inside the same session-bound JWE as other
// private details. The public family list only carries nicknames and link IDs.
export type ContactPermission = {linkId: string; sharing: boolean; available: boolean}
export interface FamilyContacts {
  list(signal: AbortSignal): Promise<ContactPermission[]>
  set(linkId: string, sharing: boolean, signal: AbortSignal): Promise<void>
  get(linkId: string, signal: AbortSignal): Promise<{name: string; mobile: string}>
}

export class FamilyContactClient extends MemberTransport implements FamilyContacts {
  constructor(send: MemberTransportFetch, owner: string, session: string) {
    super(send, owner)
    if (!session) throw new MemberDetailsError('session_required')
    this.sessionId = session
  }
  private async call(signal: AbortSignal, action: 'set_contact_sharing' | 'family_contact', linkId: string, sharing?: boolean) {
    if (!uuid.test(linkId)) throw new MemberDetailsError('invalid_scope')
    const r = await this.request('POST', { purpose: 'member_edit', action, linkId, sharing }, null, signal, sectionsPath)
    signal.throwIfAborted()
    if (r.status !== 200 || r.sessionId !== this.binding || r.etag !== null) throw new MemberDetailsError('invalid_response')
    return r.payload
  }
  async list(signal: AbortSignal) {
    // Each envelope carries at most 48 permissions under the 4 KiB limit.
    const rows: ContactPermission[] = []
    for (;;) {
      const afterLinkId = rows.at(-1)?.linkId
      const {payload: data, status, etag, sessionId} = await this.request('POST', {
        purpose:'member_edit', action:'contact_sharing', afterLinkId,
      }, null, signal, sectionsPath)
      signal.throwIfAborted()
      if (status !== 200 || etag !== null || sessionId !== this.binding ||
        !exact(data, ['items']) || !Array.isArray(data.items) || data.items.length > 48) throw new MemberDetailsError('invalid_response')
      for (const item of data.items) {
        if (!exact(item, ['linkId','sharing','available']) || typeof item.linkId !== 'string' ||
          !uuid.test(item.linkId) || item.linkId <= (rows.at(-1)?.linkId ?? '') || typeof item.sharing !== 'boolean' ||
          typeof item.available !== 'boolean') throw new MemberDetailsError('invalid_response')
        rows.push({linkId: item.linkId, sharing: item.sharing, available: item.available})
      }
      if (data.items.length < 48) return rows
    }
  }
  async set(linkId: string, sharing: boolean, signal: AbortSignal) {
    const data = await this.call(signal, 'set_contact_sharing', linkId, sharing)
    if (!exact(data, ['ok']) || data.ok !== true) throw new MemberDetailsError('invalid_response')
  }
  async get(linkId: string, signal: AbortSignal) {
    const data = await this.call(signal, 'family_contact', linkId)
    if (!exact(data, ['name','mobile']) || typeof data.name !== 'string' || !data.name.trim() ||
      [...data.name].length > 128 || /\p{Cc}/u.test(data.name) || typeof data.mobile !== 'string' ||
      !/^\+[1-9][0-9]{1,14}$/.test(data.mobile)) throw new MemberDetailsError('invalid_response')
    return {name: data.name, mobile: data.mobile}
  }
}
