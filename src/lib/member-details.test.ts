import { webcrypto } from 'node:crypto'
import { CompactEncrypt, compactDecrypt, exportJWK, generateKeyPair } from 'jose'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { MemberSubjectClient, MemberSectionClient, MemberDetailsClient, MemberDetailsError, type MemberTransportFetch } from './member-details'

const subject = 'c4015644-700b-4385-934e-d928bb8b93a3'
const sessionId = 'a'.repeat(64)
const etag = '"b021b2c8-40b5-4f6a-8051-c30f6d0e9d22"'
const details = { familyName: 'SyntheticPrivate', givenName: null, gender: null, identityDocument: null, mobile: null }
const encoder = new TextEncoder()
let keys: Awaited<ReturnType<typeof generateKeyPair>>
let publicJwk: Awaited<ReturnType<typeof exportJWK>>

beforeAll(async () => {
  vi.stubGlobal('crypto', webcrypto)
  // jsdom's typed arrays differ from Node TextEncoder/WebCrypto's realm.
  vi.stubGlobal('Uint8Array', new TextEncoder().encode('').constructor)
  keys = await generateKeyPair('RSA-OAEP-256', { modulusLength: 3072, extractable: true })
  publicJwk = await exportJWK(keys.publicKey)
})
afterAll(() => vi.unstubAllGlobals())
afterEach(() => vi.useRealTimers())

function fixture(scenario = '', serverOffset?: number) {
  let currentSession = sessionId
  const calls: RequestInit[] = []
  const requests: Record<string, unknown>[] = []
  const send: MemberTransportFetch = async (path, init, beforeSend) => {
    beforeSend?.()
    if (path.endsWith('/transport-key')) return Response.json({ version: 1, subject: scenario === 'bootstrap-owner' ? 'different' : subject, sessionId: currentSession, keyId: 'transport-v1', expiresAt: Math.floor(Date.now() / 1000) + (serverOffset ?? 0) + 120, publicJwk: { kty: publicJwk.kty, n: publicJwk.n, e: publicJwk.e, alg: 'RSA-OAEP-256', kid: 'transport-v1', use: 'enc' } }, { headers: serverOffset === undefined ? {} : { 'X-HHC-Member-Server-Time': String(Math.floor(Date.now()/1000) + serverOffset) } })
    calls.push(init)
    const wire = init.body ?? new Headers(init.headers).get('X-HHC-Member-Envelope')
    expect(typeof wire).toBe('string')
    expect(String(wire)).not.toContain('SyntheticPrivate')
    const { plaintext } = await compactDecrypt(String(wire), keys.privateKey, { keyManagementAlgorithms: ['RSA-OAEP-256'], contentEncryptionAlgorithms: ['A256GCM'] })
    const request = JSON.parse(new TextDecoder().decode(plaintext))
    requests.push(request)
    const key = Uint8Array.from(Buffer.from(request.responseKey, 'base64url'))
    const response = { version: 1, subject, sessionId: request.sessionId, operationId: request.operationId, messageId: request.messageId, method: request.method, path: request.path, status: 200, etag: request.method === 'DELETE' ? '' : etag, issuedAt: request.issuedAt, expiresAt: request.expiresAt, payload: request.method === 'GET' ? { details } : request.method === 'PUT' ? { saved: true } : { deleted: true } }
    if (path === '/member-profile/sections') {
      expect(request.path).toBe('/api/account/v1/member-profile/sections')
      expect(new Headers(init.headers).get('Content-Type')).toBe('application/jose')
      expect(new Headers(init.headers).has('X-HHC-Member-Envelope')).toBe(false)
      const read = request.payload.fields
      const operationId = request.payload.receiptId ?? request.operationId.split('.')[1]
      if (scenario.startsWith('recovery-') && !read) {
        if (request.method === 'PUT') throw new Error('response lost')
        if (scenario === 'recovery-plain') return new Response('', { status: 412 })
        const missing = scenario === 'recovery-absent'
        Object.assign(response, { status: missing ? 412 : 400,
          payload: { error_code: missing ? 'ACC_MEMBER_DETAILS_CONFLICT' : 'ACC_MEMBER_DETAILS_INVALID' } })
      } else if (scenario === 'section-denied' && request.method === 'PUT') {
        Object.assign(response, { status: 403, payload: { error_code: 'ACC_MEMBER_DETAILS_FORBIDDEN' } })
      } else {
      if (scenario === 'section-lost' && request.method === 'PUT') throw new Error('connection lost')
      if (scenario === 'section-conflict' && request.method === 'PUT') return new Response('', { status: 409 })
      Object.assign(response, { payload: read
        ? (scenario === 'section-extra' ? { emergencyName: 'SyntheticPrivate', emergencyMobile: '+12345' } : { emergencyName: 'SyntheticPrivate' })
        : { operationId: scenario === 'section-other' ? crypto.randomUUID() : operationId, expiresAt: request.issuedAt + 300, version: etag.slice(1, -1) } })
      }
    }
    if (request.payload?.action === 'subjects') {
      const self = { subjectId: subject, kind: 'self' }
      Object.assign(response, { etag: '', payload: { subjects: scenario === 'duplicate' ? [self, self] : [self] } })
    }
    if (scenario === 'invalid-details' && currentSession !== sessionId) Object.assign(response, { payload: { details: { ...details, familyName: 42 } } })
    if (scenario === 'owner') response.subject = 'different'
    if (scenario === 'message') response.messageId = crypto.randomUUID()
    if (scenario === 'method') response.method = 'DELETE'
    if (scenario === 'status') response.status = 201
    if (scenario === 'etag') response.etag = ''
    if (scenario === 'expired') response.expiresAt = response.issuedAt - 60
    if (scenario === 'unknown-field') Object.assign(response, { unexpected: true })
    if (scenario === 'wrong-key') key[0] ^= 1
    if (scenario === 'lost-write' && request.method !== 'GET') throw new Error('network error with unsafe details')
    if (request.method === 'PUT' && scenario === 'large-body') return new Response('x'.repeat(16385), { headers: { 'Content-Type': 'application/jose' } })
    if (request.method === 'PUT' && scenario === 'missing-body') return new Response(null, { headers: { 'Content-Type': 'application/jose' } })
    if (request.method === 'PUT' && scenario === 'csrf') return Response.json({ error_code: 'ACC_CSRF_TOKEN_INVALID', message: 'invalid CSRF' }, { status: 403 })
    if (request.method === 'PUT' && ['expiry-boundary', 'late-response'].includes(scenario)) vi.setSystemTime((request.expiresAt + (scenario === 'late-response' ? 1 : 0)) * 1000)
    const sealed = await new CompactEncrypt(encoder.encode(JSON.stringify(response))).setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: 'hhc-member-response+jwe' }).encrypt(key)
    return new Response(sealed, { status: scenario === 'status' ? 200 : response.status, headers: { 'Content-Type': 'application/jose', ...(response.method === 'DELETE' || request.payload?.action === 'subjects' ? {} : { ETag: etag }) } })
  }
  return { client: new MemberDetailsClient(send, subject), send, calls, requests, setSession: (next: string) => { currentSession = next } }
}

describe('member transport', () => {
  it('encrypts normal owner actions with a new key/message per call', async () => {
    const { client, calls, requests } = fixture()
    const signal = new AbortController().signal
    expect(await client.load(signal)).toEqual({ details, etag })
    expect(await client.save(details, null, signal)).toBe(etag)
    await client.remove(etag, signal)
    expect(calls.map(call => call.method)).toEqual(['GET', 'PUT', 'DELETE'])
    expect(requests.map(request => request.precondition)).toEqual([null, { ifNoneMatch: '*' }, { ifMatch: etag.slice(1, -1) }])
    expect(new Set(requests.map(request => request.responseKey)).size).toBe(3)
    expect(new Set(requests.map(request => request.messageId)).size).toBe(3)
  })
  it.each(['bootstrap-owner', 'owner', 'message', 'method', 'status', 'etag', 'expired', 'unknown-field', 'wrong-key'])('rejects %s without exposing response plaintext', async scenario => {
    const { client, calls } = fixture(scenario)
    await expect(client.load(new AbortController().signal)).rejects.toThrow('Member details request could not be completed')
    expect(calls).toHaveLength(scenario === 'bootstrap-owner' ? 0 : 1)
  })
  it('reports a lost write as uncertain and never retries it', async () => {
    const { client, calls } = fixture('lost-write')
    await client.load(new AbortController().signal)
    await expect(client.save(details, null, new AbortController().signal)).rejects.toMatchObject({ uncertain: true })
    expect(calls).toHaveLength(2)
  })
  it('aborts before any encrypted action is sent', async () => {
    const { client, calls } = fixture()
    const controller = new AbortController(); controller.abort()
    await expect(client.load(controller.signal)).rejects.not.toBeInstanceOf(MemberDetailsError)
    expect(calls).toHaveLength(0)
  })
})

it.each(['large-body', 'missing-body', 'expiry-boundary', 'late-response'])('requires reconciliation after a sent PUT with %s', async scenario => {
 vi.useFakeTimers({ toFake: ['Date'] })
 const { client, calls } = fixture(scenario)
 const signal = new AbortController().signal
 await client.load(signal)
 await expect(client.save(details, etag, signal)).rejects.toMatchObject({ uncertain: true })
 expect(calls).toHaveLength(2)
})
it('fences the old editor after a same-owner session replacement', async () => {
 const { client, calls, setSession } = fixture()
 const signal = new AbortController().signal
 await client.load(signal)
 setSession('b'.repeat(64))
 await expect(client.save(details, etag, signal)).rejects.toMatchObject({ code: 'session_changed', status: 401 })
 expect(calls).toHaveLength(1)
 await client.load(signal)
 await expect(client.save(details, etag, signal)).resolves.toBe(etag)
})
it('distinguishes a CSRF rejection from membership revocation without retry', async () => {
 const { client, calls } = fixture('csrf')
 const signal = new AbortController().signal
 await client.load(signal)
 await expect(client.save(details, etag, signal)).rejects.toMatchObject({ code: 'ACC_CSRF_TOKEN_INVALID', status: 403, uncertain: false })
 expect(calls).toHaveLength(2)
})

it('does not re-pin an editor after an invalid GET in a replacement session', async () => {
 const { client, calls, setSession } = fixture('invalid-details')
 const signal = new AbortController().signal
 await client.load(signal)
 setSession('b'.repeat(64))
 await expect(client.load(signal)).rejects.toMatchObject({ code: 'invalid_response' })
 await expect(client.save(details, etag, signal)).rejects.toMatchObject({ code: 'session_changed', status: 401 })
 expect(calls).toHaveLength(2)
})

it.each([-30, -3, -1, 1, 3, 30])('uses server clock across request and response with offset %s', async offset => {
 vi.useFakeTimers()
 const { client, requests } = fixture('', offset)
 const signal = new AbortController().signal
 await client.load(signal)
 await client.save(details, etag, signal)
 for (const request of requests) {
  expect(request.issuedAt).toBe(Math.floor(Date.now()/1000) + offset)
  expect(String(request.operationId).split('.')[0]).toBe(String(request.issuedAt))
 }
})

it.each(['1, 1','00','-1','1.5','not-time'])('rejects malformed bootstrap clock %s', async header => {
 const {readMemberClock} = await import('./member-details')
 expect(()=>readMemberClock(new Response(null,{headers:{'X-HHC-Member-Server-Time':header}}),0,10)).toThrow()
})
it('charges the full round trip and refuses the last second', async () => {
 const {readMemberClock} = await import('./member-details')
 const clock = readMemberClock(new Response(null,{headers:{'X-HHC-Member-Server-Time':'1700000000'}}),0,1100)
 expect(()=>clock.check(1700000002)).toThrow()
})

it.each(['failed','expired','aborted'])('does not dispatch a write after %s CSRF preparation',async scenario=>{
 const {AccountApi}=await import('./api')
 vi.useFakeTimers({toFake:['Date']})
 const {send,calls}=fixture('',3)
 const controller=new AbortController()
 const api=new AccountApi({baseUrl:'/api/account/v1',fetcher:async (url,init)=>{
  if(String(url).endsWith('/csrf-token')){
   if(scenario==='failed')return Response.json({},{status:503})
   if(scenario==='expired')vi.setSystemTime(Date.now()+120000)
   else controller.abort()
   return Response.json({csrf_token:crypto.randomUUID()})
  }
  return send(String(url).endsWith('/transport-key')?'/member-details/transport-key':'/member-details',init!)
 }})
 const client=new MemberDetailsClient(api.memberTransportFetch.bind(api),subject)
 const dispatched=vi.fn()
 client.onDispatch=dispatched
 await client.load(controller.signal)
 const save=client.save(details,etag,controller.signal)
 if(scenario==='aborted')await expect(save).rejects.toMatchObject({name:'AbortError'})
 else await expect(save).rejects.toMatchObject({uncertain:false})
 expect(dispatched).not.toHaveBeenCalled()
 expect(calls.map(call=>call.method)).toEqual(['GET'])
})

it.each([true,false])('bounds a stalled operation and distinguishes dispatch=%s from preparation',async dispatched=>{
 vi.useFakeTimers()
 const {send}=fixture()
 const signal=new AbortController().signal
 let start!:()=>void; const ready=new Promise<void>(resolve=>{start=resolve})
 let stall=false
 const client=new MemberDetailsClient(async(path,init,beforeSend)=>{
   if(stall && path==='/member-details'){
    if(dispatched)beforeSend?.()
    start()
    return new Promise<Response>(()=>{})
   }
   return send(path,init,beforeSend)
 },subject)
 await client.load(signal)
 stall=true
 const result=client.save(details,etag,signal).catch(e=>e)
 await ready
 await vi.advanceTimersByTimeAsync(30100)
 expect(await Promise.race([result,Promise.resolve('still waiting')])).toMatchObject({uncertain:dispatched})
})

describe('encrypted member profile sections', () => {
  const scope = { purpose: 'registration', section: 'emergency', subjectId: subject, eventId: crypto.randomUUID(), eventVersion: crypto.randomUUID() } as const
  const signal = new AbortController().signal
  function setup(scenario = '') {
    const f = fixture(scenario)
    return { ...f, section: new MemberSectionClient(f.send, subject, scope) }
  }
  it('only updates the displayed field, preserves explicit clears and binds the receipt', async () => {
    const { section, requests, calls } = setup()
    const read = await section.read(['emergencyName'], signal)
    expect(read).toEqual({ values: { emergencyName: 'SyntheticPrivate' }, etag })
    expect(requests[0]).toMatchObject({ method: 'POST', precondition: null, payload: { ...scope, fields: ['emergencyName'] } })
    const receipt = await section.patch({ emergencyName: null }, etag, signal)
    expect(requests[1].payload).toEqual({ ...scope, patch: { emergencyName: null } })
    expect(requests[1].precondition).toEqual({ ifMatch: etag.slice(1, -1) })
    expect(new Headers(calls[1].headers).get('If-Match')).toBe(etag)
    expect(receipt.operationId).toBe(String(requests[1].operationId).split('.')[1])
  })
  it.each(['recovery-expired', 'recovery-absent', 'recovery-plain'])('requires an authenticated terminal receipt result before reloading %s', async scenario => {
    const { section } = setup(scenario)
    await section.read(['emergencyName'], signal)
    await expect(section.patch({ emergencyName: null }, etag, signal)).rejects.toMatchObject({ uncertain: true })
    await expect(section.reconcile(signal)).rejects.toThrow()
    expect(section.hasPendingWrite).toBe(scenario === 'recovery-plain')
    await expect(section.patch({ emergencyName: null }, etag, signal)).rejects.toThrow()
    const read = section.read(['emergencyName'], signal)
    if (scenario === 'recovery-plain') await expect(read).rejects.toThrow()
    else await expect(read).resolves.toMatchObject({ etag })
  })
  it('keeps the operation when a post-write authorization check fails', async () => {
    const { section, requests } = setup('section-denied')
    await section.read(['emergencyName'], signal)
    await expect(section.patch({ emergencyName: null }, etag, signal)).rejects.toMatchObject({ status: 403, uncertain: true })
    expect((await section.reconcile(signal)).operationId).toBe(String(requests[1].operationId).split('.')[1])
  })
  it('distinguishes cancellation before and after dispatch', async () => {
    const { section, requests } = setup()
    await section.read(['emergencyName'], signal)
    await expect(section.patch({ emergencyName: null }, etag, AbortSignal.abort())).rejects.toThrow()
    expect(requests).toHaveLength(1)
    await section.read(['emergencyName'], signal)
    const controller = new AbortController()
    section.onDispatch = () => controller.abort()
    await expect(section.patch({ emergencyName: null }, etag, controller.signal)).rejects.toMatchObject({ uncertain: true })
    await expect(section.reconcile(signal)).resolves.toHaveProperty('operationId')
  })
  it('retains the same operation across a lost result and only reconciles by POST', async () => {
    const { section, requests } = setup('section-lost')
    await section.read(['emergencyName'], signal)
    await expect(section.patch({ emergencyName: '合成' }, etag, signal)).rejects.toMatchObject({ uncertain: true })
    await expect(section.patch({ emergencyName: '再送' }, etag, signal)).rejects.toThrow()
    const receipt = await section.reconcile(signal)
    expect(receipt.operationId).toBe(String(requests[1].operationId).split('.')[1])
    expect(requests.map(r => r.method)).toEqual(['POST', 'PUT', 'POST'])
    expect(requests[2].payload).toEqual({ ...scope, receiptId: receipt.operationId })
  })
  it('blocks stale versions, unrequested fields, empty strings and replaced sessions', async () => {
    const { section, requests, setSession } = setup()
    await section.read(['emergencyName'], signal)
    const invalid: Record<string, string>[] = [{ emergencyName: ' ' }, { emergencyMobile: '+123456' }, { passportNumber: 'x' }]
    for (const patch of invalid) {
      await expect(section.patch(patch, etag, signal)).rejects.toThrow()
    }
    await expect(section.patch({ emergencyName: '合成' }, null, signal)).rejects.toThrow()
    setSession('c'.repeat(64))
    await expect(section.patch({ emergencyName: '合成' }, etag, signal)).rejects.toMatchObject({ status: 401 })
    expect(requests).toHaveLength(1)
  })
  it('rejects extra data, unrelated receipts and conflicting writes without retries', async () => {
    await expect(setup('section-extra').section.read(['emergencyName'], signal)).rejects.toThrow()
    for (const scenario of ['section-other', 'section-conflict']) {
      const { section, requests } = setup(scenario)
      await section.read(['emergencyName'], signal)
      await expect(section.patch({ emergencyName: '合成' }, etag, signal)).rejects.toMatchObject(
        scenario === 'section-other' ? { uncertain: true } : { status: 409, uncertain: false })
      expect(requests).toHaveLength(2)
    }
  })
})

describe('profile editor', () => {
  it('encrypts a fresh factor for subject selection, scoped reads and writes', async () => {
    const {send, calls, requests} = fixture()
    const signal = new AbortController().signal
    const list = new MemberSubjectClient(send, subject)
    expect(await list.subjects('123450', signal)).toEqual([{ subjectId: subject, kind: 'self' }])
    const section = new MemberSectionClient(send, subject, {purpose:'member_edit', subjectId:subject, section:'emergency'})
    await expect(section.read(['emergencyName'], signal)).rejects.toThrow()
    await section.read(['emergencyName'], signal, '123451')
    await section.patch({emergencyName:'SyntheticPrivate'},etag,signal,'123452')
    expect(requests.map(r => (r.payload as {mfaCode:string}).mfaCode)).toEqual(['123450','123451','123452'])
    expect(JSON.stringify(calls)).not.toMatch(/12345[012]|SyntheticPrivate/)
  })
  it('verifies the original session before revealing a masked draft', async () => {
    const {send,setSession} = fixture()
    const list = new MemberSubjectClient(send, subject)
    const signal = new AbortController().signal
    await list.subjects('123450',signal)
    expect(await list.sameSession(signal)).toBe(true)
    setSession('b'.repeat(64))
    expect(await list.sameSession(signal)).toBe(false)
    await list.subjects('123451', signal)
    expect(await list.sameSession(signal)).toBe(true)
  })
  it('refuses duplicate subject responses', async () => {
    const {send} = fixture('duplicate')
    await expect(new MemberSubjectClient(send, subject).subjects('123450',new AbortController().signal)).rejects.toThrow()
  })
})
