import './profile-sections.css'
import { AlertDialog, Button, Card, DatePicker, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { BookUser, UsersRound, UserRound } from 'lucide-react'
import { FamilyLinks } from './FamilyLinks'
import { FamilyContactPicker } from '../components/FamilyContactPicker'
import { PassportCountrySelect } from '../components/PassportCountrySelect'
import { useAuth } from '../auth/auth-context'
import { memberCardMessages } from '../i18n/member-cards'
import { familyMessages } from '../i18n/family'
import { MobileNumberField } from '../components/MobileNumberField'
import { useLocale } from '../i18n/locale-context'
import { memberDetailsMessages } from '../i18n/member-details'
import { sectionMessages } from '../i18n/sections'
import { selfProfileMessages } from '../i18n/self-profile'
import {
  FamilyContactClient, type FamilyContacts, MemberDetailsError, MemberSectionClient, MemberSubjectClient, PassportPhotoClient,
  sectionFields, type MemberTransportFetch, type ProfileSubject,
} from '../lib/member-details'
import { normalizeMobile, splitMobile } from '../lib/mobile-number'
import { PassportPhotoPanel } from './PassportPhotoPanel'

const passportCountries = ['nationality', 'issuingCountry'] as const
type TextSection = 'additional' | 'travel' | 'emergency'
type Section = 'basic' | TextSection | 'photo'
type Context = { owner: string; send: MemberTransportFetch; session: string; paused: boolean; onDirty: (dirty: boolean) => void }
export type PersonalSlots = {
  birth: ReactNode
  address: ReactNode
  emergency: ReactNode
  feedback: ReactNode
  dirty: boolean
  busy: boolean
  validate: () => boolean
  save: () => void
}
type Props = Context & { renderBasic: (slots?: PersonalSlots) => ReactNode; photoEnabled: boolean; familyEnabled: boolean }


export function SelfProfileSections({ owner, send, session, paused, photoEnabled, familyEnabled, renderBasic, onDirty }: Props) {
  const { locale } = useLocale()
  const t = selfProfileMessages[locale]
  const m = memberDetailsMessages[locale]
  const [person, setPerson] = useState<ProfileSubject>()
  const [failed, setFailed] = useState(false)
  const [expired, setExpired] = useState(false)
  const dirty = useRef(new Set<Section>())
  const hiddenSince = useRef<number | undefined>(undefined)
  const report = useCallback((section: Section, value: boolean) => {
    if (value) dirty.current.add(section)
    else dirty.current.delete(section)
    onDirty(dirty.current.size > 0)
  }, [onDirty])
  const lock = useCallback(() => {
    setPerson(undefined)
    setFailed(true)
    dirty.current.clear()
    onDirty(false)
  }, [onDirty])
  useLayoutEffect(() => () => onDirty(false), [onDirty])
  useLayoutEffect(() => {
    function clear() {
      setExpired(true)
      lock()
    }
    if (paused) hiddenSince.current ??= Date.now()
    if (hiddenSince.current !== undefined && Date.now() - hiddenSince.current >= 90_000) clear()
    if (!paused) hiddenSince.current = undefined
    const timer = paused ? setTimeout(clear, 90_000) : undefined
    window.addEventListener('pagehide', clear)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', clear)
    }
  }, [paused, lock])

  useEffect(() => {
    if (paused || failed || person) return
    const attempt = new AbortController()
    const directory = new MemberSubjectClient(send, owner)
    void directory.subjects(null, attempt.signal, session).then(rows => {
      attempt.signal.throwIfAborted()
      if (directory.binding !== session || rows.length !== 1 || rows[0].kind !== 'self') throw new Error()
      setPerson(rows[0])
    }).catch(() => { if (!attempt.signal.aborted) lock() })
    return () => attempt.abort()
  }, [send, owner, session, paused, failed, person, lock])

  const family = useAuth().api.family
  const client = familyEnabled ? family : undefined
  const contacts = useMemo(() => client ? new FamilyContactClient(send, owner, session) : undefined, [client, send, owner, session])
  const [pending, setPending] = useState(0)
  const {hash} = useLocation()
  useEffect(() => {
    if (client && hash === '#family' && !paused && (person || failed)) {
      document.getElementById('family')?.focus()
    }
  }, [client,hash,paused,person,failed])

  const familyCard = client && !paused && <FamilyLinks client={client} contacts={contacts} onPendingChange={setPending} />
  const cards = memberCardMessages[locale]
  return <>
    {paused && <Skeleton className="account-page-skeleton" label={m.loading} />}
    <div hidden={paused}>
      <div className="profile-section-fields grid gap-5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <p className="text-sm">{cards.intro}</p>
          {client && <a className="member-family-jump" href="#family"><UsersRound size={18} />
            {familyMessages[locale].members}{pending > 0 && <span className="status-pill">{pending}</span>}
          </a>}
        </div>
        {person ? <MemberCards owner={owner} send={send} session={session} person={person} paused={paused}
          lock={lock} report={report} renderBasic={renderBasic} familyCard={familyCard}
          contacts={contacts} photoEnabled={photoEnabled} /> : <>
          <Card className="panel-card settings-card"><Card.Content>
            {!paused && failed && renderBasic()}
            {failed ? <div role="alert"><p>{expired ? t.expired : t.failed}</p>
              <Button onPress={() => { setExpired(false); setFailed(false) }}>{m.retry}</Button></div>
              : <Skeleton label={m.loading} />}
          </Card.Content></Card>
          {failed && familyCard}
        </>}
      </div>
    </div>
  </>
}

type Editor = { client: MemberSectionClient; original: Record<string, string>; etag: string | null }
type EditorProps = Omit<Context, 'onDirty'> & {
  person: ProfileSubject
  lock: () => void
  report: (section: Section, dirty: boolean) => void
}

function SelfPhoto({ send, owner, person, session, paused, lock, report }: EditorProps) {
  const { locale } = useLocale()
  const [client, setClient] = useState<PassportPhotoClient>()
  const onDirty = useCallback((value: boolean) => report('photo', value), [report])
  useEffect(() => {
    if (paused || client) return
    const request = new AbortController()
    const next = new PassportPhotoClient(send, owner, person, session)
    void next.perform('status', null, request.signal).then(() => {
      if (!request.signal.aborted) setClient(next)
    }).catch(error => {
      if (request.signal.aborted) return
      if (error instanceof MemberDetailsError && [401, 403].includes(error.status)) lock()
      else setClient(next)
    })
    return () => request.abort()
  }, [client, send, owner, person, session, paused, lock])
  return client ? <PassportPhotoPanel client={client} person={sectionMessages[locale].self} onLocked={lock}
    selfService paused={paused} onDirty={onDirty} /> : <Skeleton label={memberDetailsMessages[locale].loading} />
}

const fieldLimits: Record<string, number> = {
  passportFamilyName: 128, passportGivenName: 128, nationality: 96, passportNumber: 64,
  passportExpiry: 10, issuingCountry: 96, birthDate: 10, address: 256,
  emergencyName: 128, emergencyMobile: 16, emergencyRelationship: 64,
}
function invalidValue(key: string, value: string) {
  if (!value) return false
  if (key === 'emergencyMobile') return !/^\+[1-9][0-9]{1,14}$/.test(value)
  if (key === 'birthDate' || key === 'passportExpiry') {
    const date = new Date(value)
    return !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) ||
      date.getUTCFullYear() < 1 || date.toISOString().slice(0, 10) !== value
  }
  return [...value].length > fieldLimits[key] || /\p{Cc}/u.test(value)
}

function MemberCards({renderBasic, familyCard, photoEnabled, contacts, ...context}: EditorProps & {
  renderBasic: Props['renderBasic']; familyCard: ReactNode; photoEnabled: boolean; contacts?: FamilyContacts
}) {
  const {locale} = useLocale()
  const cards = memberCardMessages[locale]
  const labels = sectionMessages[locale]
  const self = selfProfileMessages[locale]
  const family = useAuth().api.family
  const extra = useSectionEditor(context, 'additional')
  const emergency = useSectionEditor(context, 'emergency', contacts)
  const travel = useSectionEditor(context, 'travel')
  const busy = extra.busy || emergency.busy
  return <>
    <Card className="panel-card settings-card">
      <Card.Header><Card.Title className="member-card-title"><UserRound/>{cards.title}</Card.Title></Card.Header>
      <Card.Content>
        {!context.paused && renderBasic({
          birth: extra.field('birthDate'), address: extra.field('address'), feedback: extra.feedback,
          emergency: <section aria-label={labels.emergency} className="member-subsection">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3>{labels.emergency}</h3>
              <div className="flex flex-wrap items-center gap-2">
                {emergency.clear}
                {family && contacts && emergency.ready && <FamilyContactPicker client={family} contacts={contacts}
                  disabled={busy} hasValues={emergency.hasContact} onPick={emergency.pick} />}
              </div>
            </div>
            <div className="member-contact-grid">
              {emergency.field('emergencyName')}{emergency.field('emergencyRelationship')}{emergency.field('emergencyMobile')}
            </div>
            {emergency.feedback}
          </section>,
          busy, dirty: extra.changed || emergency.changed,
          validate: () => extra.validate() && emergency.validate(),
          save: () => {extra.save(); emergency.save()},
        })}
      </Card.Content>
    </Card>
    {familyCard}
    <Card className="panel-card settings-card">
      <Card.Header><Card.Title className="member-card-title"><BookUser/>{cards.documents}</Card.Title></Card.Header>
      <Card.Content className="grid min-w-0 gap-4">
        <section className="grid gap-4" aria-label={self.travel}>
          <p>{cards.help}</p>
          <div className="member-text-fields grid min-w-0 gap-4">
            {['passportFamilyName','passportGivenName','passportNumber','passportExpiry','nationality','issuingCountry'].map(key =>
              <div key={key} className="min-w-0">{travel.field(key)}</div>)}
          </div>
          {travel.feedback}
          <div className="member-details-actions">
            {travel.clear}
            {travel.ready && <Button aria-label={cards.savePassport} isDisabled={travel.busy || !travel.changed} onPress={() => {if (travel.validate()) travel.save()}}>{cards.saveShort}</Button>}
          </div>
        </section>
        {photoEnabled && <section className="member-subsection">
          <h3>{self.photo}</h3><SelfPhoto {...context} />
        </section>}
      </Card.Content>
    </Card>
  </>
}

function useSectionEditor({person, lock, owner, send, session, paused, report}: EditorProps,
  section: TextSection, contacts?: FamilyContacts) {
  const [picked, setPicked] = useState<{id:string; name:string; mobile:string}>()
  const [recheckFailed, setRecheckFailed] = useState(false)
  const { locale, messages } = useLocale()
  const c = memberCardMessages[locale]
  const s = sectionMessages[locale]
  const t = selfProfileMessages[locale]
  const [editor, setEditor] = useState<Editor>()
  const [draft, setDraft] = useState<{ edits: Record<string,string>; omitted: string[] }>()
  const [values, setValues] = useState<Record<string, string>>({})
  const [phone, setPhone] = useState(splitMobile(null))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<'failed' | 'uncertain' | 'reread' | 'changed' | 'interrupted'>()
  const [saved, setSaved] = useState(false)
  const [invalid, setInvalid] = useState<string>()
  const request = useRef<AbortController | null>(null)
  const fields = sectionFields[section]
  const changes = Object.fromEntries(fields.filter(k => values[k] !== undefined && values[k].trim() !== (editor?.original[k] ?? ''))
    .map(k => [k, values[k].trim() || null]))
  const dirty = !!draft || !!Object.keys(changes).length
  const pending = editor?.client.hasPendingWrite
  const canSubmit = !paused && !busy
  const notices = { ...s, ...t }
  const m = memberDetailsMessages[locale]
  useLayoutEffect(() => {
    report(section, dirty || !!pending)
  }, [dirty, pending, report, section])
  useLayoutEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (paused || editor || problem) return
    const attempt = new AbortController()
    const client = new MemberSectionClient(send, owner, { purpose: 'member_edit', subjectId: person.subjectId, section }, session)
    void client.read(fields, attempt.signal, null).then(result => {
      attempt.signal.throwIfAborted()
      if (client.binding !== session) return lock()
      setEditor({ client, original: result.values, etag: result.etag })
      setValues(result.values)
      setPhone(splitMobile(result.values.emergencyMobile ?? null))
    }).catch(error => {
      if (attempt.signal.aborted) return
      if (error instanceof MemberDetailsError && [401, 403].includes(error.status)) lock()
      else setProblem('failed')
    })
    return () => attempt.abort()
  }, [paused, person, session, owner, section, send, editor, problem, lock, fields])
  function edit(key: string, next: string) {
    if (recheckFailed && next.trim() && ((key === 'emergencyName' && values.emergencyMobile) ||
      (key === 'emergencyMobile' && values.emergencyName?.trim()))) setRecheckFailed(false)
    setSaved(false)
    setInvalid(undefined)
    setValues(previous => ({ ...previous, [key]: next }))
  }
  function restore(keep: boolean) {
    if (!editor || !draft) return
    if (!keep) {setPicked(undefined); setRecheckFailed(false)}
    const next = keep ? { ...editor.original, ...draft.edits } : editor.original
    // Suppress defaults again on a new record, never clear a concurrently saved value.
    if (keep && !editor.etag) for (const key of draft.omitted) next[key] = ''
    setValues(next)
    setPhone(splitMobile(next.emergencyMobile ?? null))
    setDraft(undefined)
  }

  const ready = !!editor && !draft && !pending
  const changed = ready && dirty
  function validate() {
    if (!changed) return true
    if (recheckFailed) return false
    const invalidKey = fields.find(key => invalidValue(key, values[key]?.trim() ?? ''))
    if (!invalidKey) return true
    setInvalid(invalidKey)
    document.querySelector<HTMLInputElement>(`input[name="${invalidKey}"]`)?.focus()
    return false
  }
  function pick(id:string, value:{name:string; mobile:string}) {
    setPicked({id,...value})
    setRecheckFailed(false)
    setPhone(splitMobile(value.mobile))
    edit('emergencyName',value.name)
    edit('emergencyMobile',value.mobile)
    edit('emergencyRelationship','')
  }
  async function submit(clear = false) {
    if (!editor || paused || document.hidden || request.current || !canSubmit) return
    const attempt = new AbortController()
    request.current = attempt
    const { signal } = attempt
    setBusy(true)
    setProblem(undefined)
    setSaved(false)
    setInvalid(undefined)
    try {
      const usesName = picked && values.emergencyName?.trim() === picked.name
      const usesPhone = picked && values.emergencyMobile === picked.mobile
      if (picked && (usesName || usesPhone) && !pending && !clear) {
        // A revoked grant or changed phone cannot authorize a stale copy.
        const current = await contacts?.get(picked.id, signal).catch(() => undefined)
        if (signal.aborted) return
        if (document.hidden || !current || (usesName && picked.name !== current.name) || (usesPhone && picked.mobile !== current.mobile)) {
          setRecheckFailed(true)
          setPicked(undefined)
          setValues(v => ({...v, ...(usesName && {emergencyName:''}), ...(usesPhone && {emergencyMobile:''})}))
          if (usesPhone) setPhone(splitMobile(null))
          return
        }
      }
      // Defaults belong only to the first write. Never replay them over a concurrent edit.
      const patch = {...changes}
      if (section === 'travel' && !editor.etag) {
        for (const key of passportCountries) {
          if (values[key] === undefined) patch[key] = 'TW'
        }
      }
      if (pending) await editor.client.reconcile(signal, null)
      else await editor.client.patch(clear ? Object.fromEntries(fields.map(k => [k, null])) : patch, editor.etag, signal, null)
      signal.throwIfAborted()
      setPicked(undefined)
      setRecheckFailed(false)
      setSaved(true)
      setValues({})
      setPhone(splitMobile(null))
      setEditor(undefined)
    } catch (error) {
      if (signal.aborted) return
      if (editor?.client.hasPendingWrite) return setProblem('uncertain')
      if (error instanceof MemberDetailsError && [401, 403].includes(error.status)) return lock()
      // A failed write may have raced a newer edit. Preserve only local
      // changes and require a fresh read plus an explicit merge decision.
      if (editor && dirty && !clear) {
        const edits = Object.fromEntries(Object.keys(changes).map(key => [key, values[key]]))
        const omitted = section === 'travel' && !editor.etag
          ? passportCountries.filter(key => values[key] === '') : []
        setDraft({edits, omitted})
      }
      setEditor(undefined)
      setValues({})
      setPhone(splitMobile(null))
      setProblem(pending ? 'reread' : editor ? 'changed' : 'failed')
    } finally {
      request.current = null
      if (!signal.aborted) setBusy(false)
    }
  }

  const title = section === 'emergency' ? s.emergency : section === 'travel' ? t.travel : c.birth + ' / ' + c.address
  const feedback = !editor ? problem ? <div role="alert"><p>{title} · {notices[problem]}</p>
    <Button onPress={() => setProblem(undefined)}>{m.retry}</Button></div> : <Skeleton label={m.loading} />
    : draft ? <>
      <p role="alert">{m.conflict}</p>
      <ul>{Object.keys(draft.edits).map(key => <li key={key}>{s[key as keyof typeof s]}</li>)}</ul>
      <Button onPress={() => restore(true)}>{m.keep}</Button>
      <Button variant="secondary" onPress={() => restore(false)}>{m.latest}</Button>
    </> : <>
      {problem && <p className="form-error" role="alert">{notices[problem]}</p>}
      {recheckFailed && <div role="alert">
        <p>{c.check}</p>
        <Button variant="secondary" onPress={() => {
          setValues(editor.original)
          setPhone(splitMobile(editor.original.emergencyMobile ?? null))
          setRecheckFailed(false)
        }}>{m.latest}</Button>
      </div>}
      {invalid && <p role="alert" className="form-error">{s[invalid as keyof typeof s]} · {t.invalid}</p>}
      {saved && <p role="status">{title} · {s.saved}</p>}
      {pending && <Button isDisabled={!canSubmit} onPress={() => void submit()}>{s.reconcile}</Button>}
    </>

  function field(key: string) {
    if (!ready || paused) return null
    if (key === 'emergencyMobile') return <MobileNumberField draft={phone} label={c.phone} name={key}
      invalid={invalid === key} isDisabled={busy} onDirty={next => {
        setPhone(next)
        edit(key, normalizeMobile(next.number, next.country) ?? '')
      }} />
    if (key === 'birthDate' || key === 'passportExpiry') {
      const label = key === 'birthDate' ? c.birth : c.expiry
      return <DatePicker label={label} value={values[key] || null} isDisabled={busy}
        labels={{calendar:label, previous:c.previous, next:c.next}} onChange={value => edit(key,value ?? '')} />
    }
    if (key === 'nationality' || key === 'issuingCountry') {
      const issuer = key === 'issuingCountry'
      return <PassportCountrySelect label={issuer ? c.issuer : s.nationality} disabled={busy}
        value={values[key] ?? (!editor?.etag ? 'TW' : '')} onChange={value => edit(key,value)}/>
    }
    const labels:Record<string,string> = {address:c.address, emergencyName:c.contactName, passportFamilyName:c.surname,
      passportGivenName:c.given, emergencyRelationship:c.emergencyRelationship}
    return <TextField name={key} autoComplete="off" value={values[key] ?? ''}
      isInvalid={invalid === key} isDisabled={busy} onChange={value => edit(key, value)}>
      <Label>{labels[key] ?? s[key as keyof typeof s]}</Label><Input />
    </TextField>
  }
  return {field, feedback, busy, ready, changed, pick, validate,
    hasContact: !!(values.emergencyName || values.emergencyMobile || values.emergencyRelationship),
    save: () => { if (changed) void submit() },
    clear: ready && editor && Object.keys(editor.original).length > 0 &&
      <AlertDialog title={title} description={t.confirmSection}
        trigger={<Button variant="ghost" aria-label={m.remove + " " + title} isDisabled={!canSubmit}>{m.remove}</Button>}
        closeLabel={messages.security.cancel} cancelLabel={messages.security.cancel}
        confirmLabel={m.remove} onConfirm={() => submit(true)} />,
  }
}
