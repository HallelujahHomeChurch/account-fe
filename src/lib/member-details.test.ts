import { webcrypto } from 'node:crypto'
import { CompactEncrypt, compactDecrypt, exportJWK, generateKeyPair } from 'jose'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { FamilyContactClient, PassportPhotoClient, passportPhotoLimit, MemberSubjectClient, MemberSectionClient, MemberDetailsClient, MemberDetailsError, type MemberTransportFetch } from './member-details'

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

const photoTag = '"c7f24843-2a41-4684-90a3-6f7c6b07b2d9"'
const photoBytes = Uint8Array.from([255, 216, 255, ...new Array(20000).fill(12), 255, 217])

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
    if (path === '/member-profile/passport-photo') {
      const action = request.payload.action
      const uploaded = action === 'upload' || action === 'preview'
      response.etag = uploaded ? photoTag : etag
      Object.assign(response, { payload: {
        version: response.etag.slice(1, -1), present: uploaded, ...(uploaded && { expiresAt: request.issuedAt + 3600 }),
        ...(action === 'preview' && { imageBase64: Buffer.from(photoBytes).toString('base64url') }),
      } })
      if (scenario === 'photo-leak') Object.assign(response.payload, { imageBase64: 'unexpected' })
      if (scenario === 'photo-etag') Object.assign(response.payload, { version: crypto.randomUUID() })
      if (scenario === 'photo-edge') Object.assign(response.payload, { present: true, expiresAt: request.issuedAt + 1 })
      if (scenario === 'photo-expired') Object.assign(response.payload, { present: true, expiresAt: request.issuedAt })
      if (scenario === 'photo-conflict' && action === 'upload') Object.assign(response,
        { status: 412, payload: { error_code: 'ACC_MEMBER_DETAILS_CONFLICT' } })
      if (scenario === 'photo-lost' && action === 'upload') throw new Error('lost result')
      if (scenario === 'photo-bad-preview' && action === 'preview') Object.assign(response.payload, { imageBase64: 'YWJj' })
    }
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
        ? scenario === 'travel-owner' ? { passportAlias: 'LIN, ANN' }
        : (scenario === 'section-extra' ? { emergencyName: 'SyntheticPrivate', emergencyMobile: '+12345' } : { emergencyName: 'SyntheticPrivate' })
        : { operationId: scenario === 'section-other' ? crypto.randomUUID() : operationId, expiresAt: request.issuedAt + 300, version: etag.slice(1, -1) } })
      }
    }
    if (scenario.startsWith('contact-')) {
      const more = request.payload.afterLinkId
      const items = Array.from({length: more ? 1 : 48}, (_, i) => ({
        linkId: '12345678-1234-4234-9234-' + String(more && scenario !== 'contact-repeat' ? 49 : i+1).padStart(12, '0'),
        sharing: false, available: true,
      }))
      const payload = request.payload.action === 'contact_sharing' ? {items} :
        request.payload.action === 'set_contact_sharing' ? {ok: true} :
          {name:'Example', mobile:'+886900000000', ...(scenario === 'contact-extra' && {address:'unexpected'})}
      Object.assign(response, { etag: '', payload })
    }
    if(request.payload?.action==='annual_authorize' && scenario==='annual-lost') throw new TypeError('offline')
    if(request.payload?.action==='annual_resume')Object.assign(response,{etag:'',payload:{operationId:request.payload.submission.operationId,expiresAt:request.issuedAt+90}})
    if (request.payload?.action?.startsWith('annual_ticket_')) {
      Object.assign(response, {etag:'',payload:{
        entryId:scenario === 'wrong-entry' ? crypto.randomUUID() : request.payload.entryId,
        state:request.payload.action==='annual_ticket_status'?'missing':'review',
        revision:crypto.randomUUID(),until:'2097-01-01T00:00:00Z',
        ...(scenario === 'leak' && {passportNumber:'private'}),
      }})
    }
    if (request.payload?.action === 'review_registration') {
      Object.assign(response, { etag: '', payload: {
        values: scenario === 'excess' ? {name:'Example',phone:'123'} : scenario === 'empty-value' ? {name:' '} : {name:'Example'},
        available: scenario === 'duplicate-name' ? ['name','name'] : scenario === 'unsorted' ? ['phone','name']
          : scenario === 'unrequested' ? ['birthday'] : ['name'],
        expiresAt: request.issuedAt + (scenario === 'late' ? 181 : scenario === 'elapsed' ? -1 : 120),
        ...(scenario === 'raw' && { name: 'SyntheticPrivate' }),
      } })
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
    return new Response(sealed, { status: scenario === 'status' ? 200 : response.status, headers: { 'Content-Type': 'application/jose', ...(response.method === 'DELETE' || scenario.startsWith('contact-') || request.payload?.action === 'subjects' || request.payload?.action === 'review_registration' || request.payload?.action==='annual_resume' || request.payload?.action?.startsWith('annual_ticket_') ? {} : { ETag: path === '/member-profile/passport-photo' ? response.etag : etag }) } })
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
  it('keeps the family contact reference outside registration', async () => {
    const { section, requests } = setup()
    await expect(section.read(['emergencyLinkId'],signal)).rejects.toThrow()
    expect(requests).toHaveLength(0)
  })
  it('keeps passport alias in the owner editor only', async () => {
    const {send,requests} = fixture('travel-owner')
    const fields = ['passportAlias']
    const event = new MemberSectionClient(send, subject, {...scope,section:'travel'})
    for (const key of fields) await expect(event.read([key],signal)).rejects.toThrow()
    expect(requests).toHaveLength(0)
    const owner = new MemberSectionClient(send, subject, {purpose:'member_edit',section:'travel',subjectId:subject})
    const result = await owner.read(fields,signal,null)
    expect(result.values).toEqual({passportAlias:'LIN, ANN'})
    await owner.patch({passportAlias:null},etag,signal,null)
    expect(requests[1]).toMatchObject({payload:{patch:{passportAlias:null}}})
  })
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
  it('rejects the first self lookup or section read under a different session before sending a code', async () => {
    const { send, setSession, calls } = fixture()
    const signal = new AbortController().signal
    const list = new MemberSubjectClient(send, subject)
    const section = new MemberSectionClient(send, subject, { purpose:'member_edit', subjectId:subject, section:'travel' }, sessionId)
    setSession('b'.repeat(64))
    await expect(list.subjects('123450', signal, sessionId)).rejects.toMatchObject({ code: 'session_changed' })
    await expect(section.read(['nationality'], signal, '123451')).rejects.toMatchObject({ code: 'session_changed' })
    expect(calls).toHaveLength(0)
  })
  it('refuses duplicate subject responses', async () => {
    const {send} = fixture('duplicate')
    await expect(new MemberSubjectClient(send, subject).subjects('123450',new AbortController().signal)).rejects.toThrow()
  })
})

describe('isolated passport photo transport', () => {
  const signal = new AbortController().signal
  const self = { kind: 'self' as const, subjectId: subject }
  const jpeg = new File([photoBytes], 'unused-fixture-name.jpg', { type: 'image/jpeg' })

  it.each([self, { kind: 'elder' as const, subjectId: crypto.randomUUID() }])('pins $kind and uses only a fresh-factor photo JWE', async person => {
    const { send, calls, requests } = fixture()
    const client = new PassportPhotoClient(send, subject, person, sessionId)
    await expect(client.perform('upload', '100001', signal, jpeg)).rejects.toMatchObject({ code: 'invalid_action' })
    await expect(client.perform('status', '', signal)).rejects.toMatchObject({ code: 'factor_required' })
    await client.perform('status', '100001', signal)
    await client.perform('upload', '100002', signal, jpeg)
    const view = await client.perform('preview', '100003', signal)
    expect(view?.preview).toMatchObject({ type: 'image/jpeg', size: photoBytes.length })
    expect(view?.lifetimeMs).toBe(30_000)
    await client.perform('delete', '100004', signal)
    expect(client.status?.expiresAt).toBeUndefined()
    await expect(client.perform('preview', '100005', signal)).rejects.toMatchObject({ code: 'invalid_action' })
    expect(calls).toHaveLength(4)
    const scope = { purpose: 'member_edit', subjectId: person.subjectId }
    const version = photoTag.slice(1, -1)
    expect(requests.map(row => row.payload)).toEqual([
      { ...scope, action: 'status', mfaCode: '100001' },
      { ...scope, action: 'upload', mfaCode: '100002', version: etag.slice(1, -1), imageBase64: Buffer.from(photoBytes).toString('base64url') },
      { ...scope, action: 'preview', mfaCode: '100003', version },
      { ...scope, action: 'delete', mfaCode: '100004', version },
    ])
    for (const request of requests) expect(request).toMatchObject({ method: 'POST', path: '/api/account/v1/member-profile/passport-photo', precondition: null })
    for (const call of calls) {
      expect(call.cache).toBe('no-store')
      expect(new Headers(call.headers).has('If-Match')).toBe(false)
      expect(new Headers(call.headers).has('If-None-Match')).toBe(false)
      expect(call.body).not.toContain('unused-fixture-name')
    }
  })

  it('drops expired status and blocks a stale preview before sending a new code', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { send, calls } = fixture('', 60)
    const client = new PassportPhotoClient(send, subject, self, sessionId)
    await client.perform('status', '100001', signal)
    await client.perform('upload', '100002', signal, jpeg)
    await client.perform('preview', '100003', signal)
    vi.setSystemTime(Date.now() + 3600_000)
    expect(client.status).toBeUndefined()
    await expect(client.perform('preview', '100004', signal)).rejects.toMatchObject({ code: 'invalid_action' })
    expect(calls).toHaveLength(3)
  })

  it('refuses a photo inside the server clock rounding margin', async () => {
    const client = new PassportPhotoClient(fixture('photo-edge', 60).send, subject, self, sessionId)
    await expect(client.perform('status', '100001', signal)).rejects.toMatchObject({code: 'expired'})
    expect(client.status).toBeUndefined()
  })

  it.each(['photo-etag', 'photo-leak', 'photo-expired'])('rejects invalid status %s', async scenario => {
    const client = new PassportPhotoClient(fixture(scenario).send, subject, self, sessionId)
    await expect(client.perform('status', '100001', signal)).rejects.toMatchObject({ code: 'invalid_response' })
    expect(client.status).toBeUndefined()
  })

  it.each(['photo-conflict', 'photo-lost', 'photo-bad-preview'])('invalidates the version after %s and never auto-retries', async scenario => {
    const {send, calls} = fixture(scenario)
    const client = new PassportPhotoClient(send, subject, self, sessionId)
    await client.perform('status', '100001', signal)
    const upload = client.perform('upload', '100002', signal, jpeg)
    if (scenario === 'photo-bad-preview') {
      await upload
      await expect(client.perform('preview', '100003', signal)).rejects.toMatchObject({ code: 'invalid_response' })
    } else await expect(upload).rejects.toMatchObject({ status: scenario === 'photo-conflict' ? 412 : 0 })
    expect(client.status).toBeUndefined()
    await expect(client.perform('upload', '100004', signal, jpeg)).rejects.toMatchObject({ code: 'invalid_action' })
    expect(calls).toHaveLength(scenario === 'photo-bad-preview' ? 3 : 2)
  })

  it('allows only uploads 35 seconds and invalidates the version on timeout', async () => {
    const {send} = fixture()
    let stall = false
    const wait = vi.fn(() => new Promise<Response>(() => {}))
    const client = new PassportPhotoClient((...args) => stall ? wait() : send(...args), subject, self, sessionId)
    await client.perform('status', '100001', signal)
    vi.useFakeTimers()
    stall = true
    const upload = client.perform('upload', '100002', signal, jpeg)
    const timedOut = expect(upload).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(wait).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(5_000)
    await timedOut
    expect(client.status).toBeUndefined()
    expect(wait).toHaveBeenCalledOnce()
    const check = expect(client.perform('status','100003',signal)).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(30_000)
    await check
  })

  it('fits the 2 MiB PNG input limit within the isolated 4 MiB wire bound', async () => {
    const {send, calls} = fixture()
    const client = new PassportPhotoClient(send, subject, self, sessionId)
    await client.perform('status', '100001', signal)
    const bytes = new Uint8Array(passportPhotoLimit)
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10])
    await client.perform('upload', '100002', signal, new File([bytes], 'sample.png', {type: 'image/png'}))
    expect(String(calls[1].body).length).toBeLessThan(4 * 1024 * 1024)
    expect(String(calls[1].body).length).toBeGreaterThan(3 * 1024 * 1024)
  })

  it('blocks stale sessions even before the first photo action', async () => {
    const { send, calls, setSession } = fixture()
    const client = new PassportPhotoClient(send, subject, self, sessionId)
    setSession('b'.repeat(64))
    await expect(client.perform('status', '100001', signal)).rejects.toMatchObject({ code: 'session_changed' })
    expect(calls).toHaveLength(0)
  })

  it.each([
    new File([], 'empty.png', { type: 'image/png' }),
    new File([new Uint8Array(passportPhotoLimit + 1)], 'large.png', { type: 'image/png' }),
    new File([photoBytes], 'wrong.png', { type: 'image/png' }),
    new File(['text'], 'unsupported.svg', { type: 'image/svg+xml' }),
  ])('does not transmit $name', async file => {
    const { send, calls } = fixture()
    const client = new PassportPhotoClient(send, subject, self, sessionId)
    await client.perform('status', '100001', signal)
    await expect(client.perform('upload', '100002', signal, file)).rejects.toMatchObject({ code: 'invalid_file' })
    expect(calls).toHaveLength(1)
  })
})

describe('self profile review for one registration preview', () => {
  const scope = { subjectId: subject, eventId: crypto.randomUUID(), eventVersion: crypto.randomUUID(),
    programRevision: crypto.randomUUID(), surfaceRevision: crypto.randomUUID() }
  const signal = new AbortController().signal
  it('pins self and sends only the agreed scope in a separate JWE', async () => {
    const {send, requests, calls, setSession} = fixture()
    const client = new MemberSubjectClient(send, subject)
    await expect(client.reviewRegistration(scope, ['name'], '123451', signal)).rejects.toThrow()
    await client.subjects('123450', signal)
    await expect(client.reviewRegistration({...scope, subjectId: crypto.randomUUID()}, ['name'], '123451', signal)).rejects.toThrow()
    await expect(client.reviewRegistration(scope, ['phone','name'], '123451', signal)).rejects.toThrow()
    await expect(client.reviewRegistration(scope, [], '123451', signal)).rejects.toThrow()
    await expect(client.reviewRegistration(scope, ['phone'], '', signal)).rejects.toThrow()
    const grant = await client.reviewRegistration(scope, ['name','phone'], '123451', signal)
    expect(grant.available).toEqual(['name'])
    expect(grant.values).toEqual({name:'Example'})
    expect(grant.remainingMs()).toBeGreaterThan(0)
    expect(requests[1].payload).toEqual({...scope,purpose:'member_edit',action:'review_registration',display:true,fields:['name','phone'],mfaCode:'123451'})
    expect(requests[1].precondition).toBeNull()
    expect(JSON.stringify(calls)).not.toMatch(/"123451"|review_registration|"phone"/)
    setSession('b'.repeat(64))
    await expect(client.reviewRegistration(scope, ['name'], '123452', signal)).rejects.toMatchObject({code:'session_changed'})
    expect(calls).toHaveLength(2)
  })
  it('binds a pending dependent to the applicant contact without sending their name or travel document',async()=>{
    const {send,requests}=fixture('annual-lost')
    const client=new MemberSubjectClient(send,subject)
    await client.registrationSubjects(signal)
    const guest={kind:'child' as const,name:'NOT_FOR_WIRE',subjectId:crypto.randomUUID(),choice:'pending' as const,basicVersion:crypto.randomUUID(),additionalVersion:crypto.randomUUID()}
    const submission={mode:'live' as const,subjects:[subject,guest.subjectId],eventId:scope.eventId,eventVersion:scope.eventVersion,operationId:crypto.randomUUID(),application:{}}
    await expect(client.authorizeAnnual(submission,'independent',crypto.randomUUID(),crypto.randomUUID(),undefined,'123456',signal,[{...guest,subjectId:subject}])).rejects.toMatchObject({code:'invalid_scope'})
    await client.authorizeAnnual(submission,'independent',crypto.randomUUID(),crypto.randomUUID(),undefined,'123456',signal,[guest])
    expect(requests[1].payload).toMatchObject({participants:[{kind:'self',delegateToOffice:false},{subjectId:guest.subjectId,useApplicantContact:true,delegateToOffice:true}]})
    expect(JSON.stringify(requests)).not.toMatch(/NOT_FOR_WIRE|travelVersion/)
    expect(requests[2].payload).toMatchObject({action:'annual_resume',participants:[{kind:'self'},{kind:'child',choice:'pending'}]})
  })
  it('keeps event-only passports off the profile, retry and independent applications',async()=>{
    const {send,requests}=fixture('annual-lost')
    const client=new MemberSubjectClient(send,subject)
    await client.registrationSubjects(signal)
    const passport={passportFamilyName:'TEST',passportGivenName:'GUEST',passportNumber:'DEMO0100',passportExpiry:'2035-01-01',nationality:'TWN',issuingCountry:'TWN'}
    const guest={kind:'child' as const,name:'Guest',subjectId:crypto.randomUUID(),choice:'office' as const,basicVersion:crypto.randomUUID(),additionalVersion:crypto.randomUUID(),passport}
    const submission={mode:'live' as const,subjects:[subject,guest.subjectId],eventId:scope.eventId,eventVersion:scope.eventVersion,operationId:crypto.randomUUID(),application:{}}
    const apply=(choice:'office'|'independent',version?:string)=>client.authorizeAnnual(submission,choice,crypto.randomUUID(),crypto.randomUUID(),version,'123456',signal,[guest],passport)
    await expect(apply('independent')).rejects.toMatchObject({code:'invalid_scope'})
    await expect(apply('office',crypto.randomUUID())).rejects.toMatchObject({code:'invalid_scope'})
    expect(requests).toHaveLength(1)
    await apply('office')
    expect(requests[1].payload).toMatchObject({participants:[{kind:'self',passport},{kind:'child',passport,delegateToOffice:true}]})
    expect(JSON.stringify(requests[2])).not.toMatch(/DEMO0100|passportNumber/)
    expect(requests.every(r=>r.method==='POST')).toBe(true)
  })
  it('only resumes the original operation when the encrypted authorization response is lost',async()=>{
    const {send,requests}=fixture('annual-lost')
    const client=new MemberSubjectClient(send,subject)
    await client.registrationSubjects(signal)
    const submission={mode:'live' as const,subjects:[subject],eventId:scope.eventId,eventVersion:scope.eventVersion,operationId:crypto.randomUUID(),application:{}}
    await expect(client.authorizeAnnual({...submission,application:{note:'測'.repeat(2500)}},'pending',crypto.randomUUID(),crypto.randomUUID(),undefined,'123456',signal)).rejects.toMatchObject({status:413})
    await client.authorizeAnnual(submission,'pending',crypto.randomUUID(),crypto.randomUUID(),undefined,'123456',signal)
    expect(requests.map(r=>(r.payload as {action:string}).action)).toEqual(['subjects','annual_authorize','annual_resume'])
    expect(requests[2].payload).toEqual({purpose:'member_edit',action:'annual_resume',submission,participants:[{subjectId:subject,kind:'self',choice:'pending'}]})
  })
  it('binds the passport supplement to the original entry and current profile session', async () => {
    const {send,requests,calls,setSession} = fixture('ok')
    const client = new MemberSubjectClient(send,subject)
    const entry=crypto.randomUUID()
    await client.registrationSubjects(signal)
    const status=await client.annualTicket(scope.eventId,entry,signal)
    const amendment={revision:status.revision,travelVersion:crypto.randomUUID(),code:'123457',delegateToOffice:true as const}
    const saved=await client.annualTicket(scope.eventId,entry,signal,amendment)
    expect(saved.state).toBe('review')
    expect(requests[2].payload).toEqual({subjectId:subject,eventId:scope.eventId,entryId:entry,purpose:'member_edit',action:'annual_ticket_amend',revision:status.revision,travelVersion:amendment.travelVersion,delegateToOffice:true,mfaCode:'123457'})
    expect(JSON.stringify(calls)).not.toContain('annual_ticket_amend')
    const passport={passportFamilyName:'SAMPLE',passportGivenName:'TEST',passportNumber:'DEMO9102',passportExpiry:'2035-01-01',nationality:'TWN',issuingCountry:'TWN'}
    const manual={passport,revision:saved.revision,code:'123458',delegateToOffice:true as const}
    await expect(client.annualTicket(scope.eventId,entry,signal,amendment,crypto.randomUUID())).rejects.toThrow()
    await expect(client.annualTicket(scope.eventId,entry,signal,{...manual,passport:{...passport,alias:'extra'}})).rejects.toThrow()
    await client.annualTicket(scope.eventId,entry,signal,manual)
    expect(requests[3].payload).toEqual({subjectId:subject,eventId:scope.eventId,entryId:entry,purpose:'member_edit',action:'annual_ticket_manual',revision:saved.revision,passport,delegateToOffice:true,mfaCode:'123458'})
    expect(JSON.stringify(calls)).not.toMatch(/DEMO9102|annual_ticket_manual/)
    setSession('b'.repeat(64))
    await expect(client.annualTicket(scope.eventId,entry,signal,amendment)).rejects.toMatchObject({code:'session_changed'})
    for(const mode of ['wrong-entry','leak']){
      const wrong=new MemberSubjectClient(fixture(mode).send,subject)
      await wrong.registrationSubjects(signal)
      await expect(wrong.annualTicket(scope.eventId,entry,signal)).rejects.toThrow()
    }
  })
  it('discovers only self without consuming the code for event review', async () => {
    const { send, requests } = fixture('ok')
    const client = new MemberSubjectClient(send, subject)
    expect(await client.registrationSubjects(signal)).toEqual([{kind:'self',subjectId:subject}])
    expect(requests[0].payload).toEqual({purpose:'member_edit',action:'subjects'})
    await expect(client.reviewRegistration(scope,['name'],'',signal)).rejects.toThrow()
    await expect(new MemberSubjectClient(fixture('duplicate').send,subject).registrationSubjects(signal)).rejects.toThrow()
  })
  it.each(['excess','empty-value','raw','duplicate-name','unsorted','unrequested','elapsed','late'])('refuses a malformed %s reply', async scenario => {
    // The late fixture is 181 seconds from issue. Crossing a wall-clock
    // second before validation would make it valid at the 180-second limit.
    if (scenario === 'late') vi.useFakeTimers({ toFake: ['Date'] })
    const client = new MemberSubjectClient(fixture(scenario).send, subject)
    await client.subjects('123450',signal)
    await expect(client.reviewRegistration(scope,['name','phone'],'123451',signal)).rejects.toThrow()
  })
})

describe('encrypted family contact', () => {
  it('reads all pages of permission flags and requests only the selected contact', async () => {
    const f = fixture('contact-normal')
    const client = new FamilyContactClient(f.send, subject, sessionId)
    const signal = new AbortController().signal
    const rows = await client.list(signal)
    expect(rows).toHaveLength(49)
    const linkId = rows[48].linkId
    await client.set(linkId, false, signal)
    await expect(client.get(linkId, signal)).resolves.toEqual({name:'Example', mobile:'+886900000000'})
    expect(f.requests.map(request => request.payload)).toEqual([
      {purpose:'member_edit', action:'contact_sharing'},
      {purpose:'member_edit', action:'contact_sharing', afterLinkId:rows[47].linkId},
      {purpose:'member_edit', action:'set_contact_sharing', linkId, sharing:false},
      {purpose:'member_edit', action:'family_contact', linkId},
    ])
  })
  it('rejects repeated cursors, excess disclosure and changed sessions', async () => {
    const signal = new AbortController().signal
    const repeated = new FamilyContactClient(fixture('contact-repeat').send, subject, sessionId)
    await expect(repeated.list(signal)).rejects.toThrow(MemberDetailsError)
    const f = fixture('contact-extra')
    const client = new FamilyContactClient(f.send, subject, sessionId)
    await expect(client.get(crypto.randomUUID(), signal)).rejects.toThrow(MemberDetailsError)
    f.setSession('b'.repeat(64))
    await expect(client.list(signal)).rejects.toMatchObject({status:401})
    expect(f.requests).toHaveLength(1)
  })
})
