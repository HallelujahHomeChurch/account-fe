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
const scanReading = { family: 'EXAMPLE', given: 'MEI LIN', number: 'TEST123', expiry: '2030-01-01',
  birth: '2019-02-01', issuer: 'TW', nationality: 'TW', gender: 'female' }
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
      if (action === 'scan') {
        response.etag = scenario === 'scan-tag' ? etag : photoTag
        const version = scenario === 'scan-version' ? crypto.randomUUID() : photoTag.slice(1,-1)
        const status = scenario.startsWith('scan-status-') ? scenario.slice('scan-status-'.length) : 'ok'
        const reading = scenario === 'scan-partial' ? {...scanReading, given: undefined} : scanReading
        Object.assign(response, { payload: {version, status, ...(status === 'ok' && {reading})} })
        if (scenario === 'scan-leak') Object.assign(response.payload, {imageBase64: 'unexpected'})
      }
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
        ? scenario === 'passport-name' ? { passportName: 'LIN,  ANN' }
        : scenario === 'travel-owner' ? { passportAlias: 'LIN, ANN' }
        : scenario === 'full-dependent' ? { fullName: '王 Mary-Jane' }
        : scenario === 'mixed-dependent' ? { fullName: '王 Mary-Jane', singleName: '王' }
        : scenario === 'old-dependent' ? { familyName: '王', givenName: '小明' }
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
    const nameHeader: Record<string,string> = scenario.startsWith('name-mode-')
      ? { 'X-HHC-Single-Name': scenario.slice('name-mode-'.length) } : {}
    if (scenario==='passport-name') nameHeader['X-HHC-Passport-Name']='1'
    if (scenario==='full-dependent') nameHeader['X-HHC-Dependent-Full-Name']='1'
    return new Response(sealed, { status: scenario === 'status' ? 200 : response.status, headers: { ...nameHeader, 'Content-Type': 'application/jose', ...(response.method === 'DELETE' || scenario.startsWith('contact-') || request.payload?.action === 'subjects' ? {} : { ETag: path === '/member-profile/passport-photo' ? response.etag : etag }) } })
  }
  return { client: new MemberDetailsClient(send, subject), send, calls, requests, setSession: (next: string) => { currentSession = next } }
}

describe('member transport', () => {
  it.each([['1',true,true],['0',true,false],['unknown',false,false]] as const)(
    'honors the name capability header %s after a verified read', async (mode, readable, writable) => {
      const { client } = fixture('name-mode-' + mode)
      const loaded = await client.load(new AbortController().signal)
      expect(client.supportsSingleName).toBe(readable)
      expect(!!loaded.singleNameEnabled).toBe(writable)
    })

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
  const scope = { purpose: 'member_edit', section: 'emergency', subjectId: subject } as const
  const signal = new AbortController().signal
  function setup(scenario = '') {
    const f = fixture(scenario)
    return { ...f, section: new MemberSectionClient(f.send, subject, scope) }
  }
  it('rejects retired event scopes before reading any member data', () => {
    const event = { ...scope, purpose: 'registration', eventId: crypto.randomUUID(), eventVersion: crypto.randomUUID() }
    expect(() => new MemberSectionClient(fixture().send, subject, event as never)).toThrow()
  })
  it('negotiates full passport names and prevents partial name writes', async () => {
    const {send,requests} = fixture('passport-name')
    const directory = new MemberSubjectClient(send,subject)
    expect(directory.supportsPassportName).toBe(false)
    await directory.subjects('123451',signal)
    expect(directory.supportsPassportName).toBe(true)
    const client = new MemberSectionClient(send,subject,{...scope,section:'travel'})
    const fields = ['passportName','passportGivenName','passportFamilyName']
    const text = await client.read(fields,signal,'123452')
    expect(text.values).toEqual({passportName:'LIN,  ANN'})
    const change = {passportName:'SOLO',passportGivenName:null,passportFamilyName:null}
    for (const patch of [{passportName:'SOLO'}, {...change,passportGivenName:'A'}, {...change,passportFamilyName:'A',passportGivenName:'B'},
      ...['X'.repeat(258), 'S\uFFFE','S\uFFFF','_x003c_', 'S\u202eO'].map(passportName=>({...change,passportName}))])
      await expect(client.patch(patch,etag,signal,'123453')).rejects.toMatchObject({code:'invalid_patch'})
    await client.patch(change,etag,signal,'123453')
    expect(requests).toHaveLength(3)
    expect(requests[2]).toMatchObject({payload:{patch:change}})
  })

  it('keeps passport alias in the owner editor only', async () => {
    const {send,requests} = fixture('travel-owner')
    const fields = ['passportAlias']
    const owner = new MemberSectionClient(send, subject, {purpose:'member_edit',section:'travel',subjectId:subject})
    const result = await owner.read(fields,signal,null)
    expect(result.values).toEqual({passportAlias:'LIN, ANN'})
    await owner.patch({passportAlias:null},etag,signal,null)
    expect(requests[1]).toMatchObject({payload:{patch:{passportAlias:null}}})
  })
  it('allows only existing dependent full names through an authorized verified section', async () => {
    const { send, requests } = fixture('full-dependent')
    const directory = new MemberSubjectClient(send, subject)
    expect(directory.supportsDependentFullName).toBe(false)
    await directory.subjects('123451', signal)
    expect(directory.supportsDependentFullName).toBe(true)
    const dependent = new MemberSectionClient(send, subject, { ...scope, subjectId:crypto.randomUUID(), section:'dependent_basic' })
    const fields = ['familyName','givenName','singleName','fullName','gender','mobile']
    await expect(dependent.read(fields, signal, '123452')).resolves.toEqual({values:{fullName:'王 Mary-Jane'},etag})
    const rejected: Record<string, string | null>[] = [{singleName:'王'}, {familyName:'王',givenName:'明'},
      {fullName:null}, {fullName:'王'.repeat(201)}, {fullName:'王\u202e明'}]
    for (const patch of rejected) {
      await expect(dependent.patch(patch,etag,signal,'123453')).rejects.toMatchObject({code:'invalid_patch'})
    }
    await dependent.patch({fullName:'王 David'},etag,signal,'123453')
    expect(requests).toHaveLength(3)
    expect(requests[2]).toMatchObject({payload:{patch:{fullName:'王 David'}}})
  })
  it('keeps legacy name writes separate and rejects mixed dependent formats', async () => {
    const fields = ['familyName','givenName','singleName','fullName']
    const dependent = {...scope,subjectId:crypto.randomUUID(),section:'dependent_basic'} as const
    const old = new MemberSectionClient(fixture('old-dependent').send,subject,dependent)
    await old.read(fields,signal,'123451')
    await expect(old.patch({fullName:'王明'},etag,signal,'123452')).rejects.toMatchObject({code:'invalid_patch'})
    const mixed = new MemberSectionClient(fixture('mixed-dependent').send,subject,dependent)
    await expect(mixed.read(fields,signal,'123451')).rejects.toMatchObject({code:'invalid_response'})
    await expect(setup().section.read(['fullName'],signal,'123451')).rejects.toMatchObject({code:'invalid_read'})
  })
  it('only updates the displayed field, preserves explicit clears and binds the receipt', async () => {
    const { section, requests, calls } = setup()
    const read = await section.read(['emergencyName'], signal, null)
    expect(read).toEqual({ values: { emergencyName: 'SyntheticPrivate' }, etag })
    expect(requests[0]).toMatchObject({ method: 'POST', precondition: null, payload: { ...scope, fields: ['emergencyName'] } })
    const receipt = await section.patch({ emergencyName: null }, etag, signal, null)
    expect(requests[1].payload).toEqual({ ...scope, patch: { emergencyName: null } })
    expect(requests[1].precondition).toEqual({ ifMatch: etag.slice(1, -1) })
    expect(new Headers(calls[1].headers).get('If-Match')).toBe(etag)
    expect(receipt.operationId).toBe(String(requests[1].operationId).split('.')[1])
  })
  it.each(['recovery-expired', 'recovery-absent', 'recovery-plain'])('requires an authenticated terminal receipt result before reloading %s', async scenario => {
    const { section } = setup(scenario)
    await section.read(['emergencyName'], signal, null)
    await expect(section.patch({ emergencyName: null }, etag, signal, null)).rejects.toMatchObject({ uncertain: true })
    await expect(section.reconcile(signal, null)).rejects.toThrow()
    expect(section.hasPendingWrite).toBe(scenario === 'recovery-plain')
    await expect(section.patch({ emergencyName: null }, etag, signal, null)).rejects.toThrow()
    const read = section.read(['emergencyName'], signal, null)
    if (scenario === 'recovery-plain') await expect(read).rejects.toThrow()
    else await expect(read).resolves.toMatchObject({ etag })
  })
  it('keeps the operation when a post-write authorization check fails', async () => {
    const { section, requests } = setup('section-denied')
    await section.read(['emergencyName'], signal, null)
    await expect(section.patch({ emergencyName: null }, etag, signal, null)).rejects.toMatchObject({ status: 403, uncertain: true })
    expect((await section.reconcile(signal, null)).operationId).toBe(String(requests[1].operationId).split('.')[1])
  })
  it('distinguishes cancellation before and after dispatch', async () => {
    const { section, requests } = setup()
    await section.read(['emergencyName'], signal, null)
    await expect(section.patch({ emergencyName: null }, etag, AbortSignal.abort(), null)).rejects.toThrow()
    expect(requests).toHaveLength(1)
    await section.read(['emergencyName'], signal, null)
    const controller = new AbortController()
    section.onDispatch = () => controller.abort()
    await expect(section.patch({ emergencyName: null }, etag, controller.signal, null)).rejects.toMatchObject({ uncertain: true })
    await expect(section.reconcile(signal, null)).resolves.toHaveProperty('operationId')
  })
  it('retains the same operation across a lost result and only reconciles by POST', async () => {
    const { section, requests } = setup('section-lost')
    await section.read(['emergencyName'], signal, null)
    await expect(section.patch({ emergencyName: '合成' }, etag, signal, null)).rejects.toMatchObject({ uncertain: true })
    await expect(section.patch({ emergencyName: '再送' }, etag, signal, null)).rejects.toThrow()
    const receipt = await section.reconcile(signal, null)
    expect(receipt.operationId).toBe(String(requests[1].operationId).split('.')[1])
    expect(requests.map(r => r.method)).toEqual(['POST', 'PUT', 'POST'])
    expect(requests[2].payload).toEqual({ ...scope, receiptId: receipt.operationId })
  })
  it('blocks stale versions, unrequested fields, empty strings and replaced sessions', async () => {
    const { section, requests, setSession } = setup()
    await section.read(['emergencyName'], signal, null)
    const invalid: Record<string, string>[] = [{ emergencyName: ' ' }, { emergencyMobile: '+123456' }, { passportNumber: 'x' }]
    for (const patch of invalid) {
      await expect(section.patch(patch, etag, signal, null)).rejects.toThrow()
    }
    await expect(section.patch({ emergencyName: '合成' }, null, signal, null)).rejects.toThrow()
    setSession('c'.repeat(64))
    await expect(section.patch({ emergencyName: '合成' }, etag, signal, null)).rejects.toMatchObject({ status: 401 })
    expect(requests).toHaveLength(1)
  })
  it('rejects extra data, unrelated receipts and conflicting writes without retries', async () => {
    await expect(setup('section-extra').section.read(['emergencyName'], signal, null)).rejects.toThrow()
    for (const scenario of ['section-other', 'section-conflict']) {
      const { section, requests } = setup(scenario)
      await section.read(['emergencyName'], signal, null)
      await expect(section.patch({ emergencyName: '合成' }, etag, signal, null)).rejects.toMatchObject(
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

  const version = photoTag.slice(1,-1)
  async function uploaded(scenario = '') {
    const test = fixture(scenario)
    const client = new PassportPhotoClient(test.send, subject, self, sessionId)
    await client.perform('status', null, signal)
    await client.perform('upload', null, signal, jpeg)
    return {...test, client}
  }

  it('reads only the confirmed photo version inside a session-bound JWE without uploading another image', async () => {
    const {client, requests, calls, setSession} = await uploaded()
    await expect(client.scan(crypto.randomUUID(),signal)).rejects.toMatchObject({code:'invalid_action'})
    expect(calls).toHaveLength(2)
    await expect(client.scan(version,signal)).resolves.toEqual(scanReading)
    expect(requests[2].payload).toEqual({purpose:'member_edit', subjectId:subject, action:'scan', version})
    expect(requests[2]).toMatchObject({method:'POST', path:'/api/account/v1/member-profile/passport-photo', sessionId})
    expect(calls[2].cache).toBe('no-store')
    expect(calls[2].body).not.toContain(version)
    setSession('b'.repeat(64))
    await expect(client.scan(version,signal)).rejects.toMatchObject({status:401})
    expect(calls).toHaveLength(3)
  })

  it.each(['scan-tag','scan-version','scan-leak'])('rejects %s before review', async scenario => {
    const {client} = await uploaded(scenario)
    await expect(client.scan(version,signal)).rejects.toMatchObject({code:'invalid_response'})
  })

  it.each(['manual','busy','timeout','unavailable','conflict','glare','shadow','partial'])('keeps preview available when the scan returns %s', async status => {
    const {client} = await uploaded(status === 'partial' ? 'scan-partial' : 'scan-status-' + status)
    await expect(client.scan(version,signal)).resolves.toBe(['glare','shadow'].includes(status) ? status : undefined)
    expect(client.status?.version).toBe(version)
    expect(await client.perform('preview',null,signal)).toHaveProperty('preview')
  })

  it.each(['preview', 'delete'] as const)('does not block %s while a scan is running', async action => {
    const {send} = fixture()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let pause = false
    const client = new PassportPhotoClient(async (...args) => {
      if (pause) await gate
      return send(...args)
    }, subject, self, sessionId)
    await client.perform('status',null,signal)
    await client.perform('upload',null,signal,jpeg)
    pause = true
    const pending = client.scan(version,signal)
    pause = false
    const operation = client.perform(action,null,signal)
    if (action === 'delete') await operation
    release()
    if (action === 'delete') await expect(pending).rejects.toMatchObject({code:'invalid_response'})
    else {
      await expect(pending).resolves.toEqual(scanReading)
      expect(await operation).toHaveProperty('preview')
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
