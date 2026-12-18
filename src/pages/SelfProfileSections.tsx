import './profile-sections.css'
import { AlertDialog, Button, Card, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { FamilyLinkEntry } from '../components/FamilyLinkEntry'
import { MobileNumberField } from '../components/MobileNumberField'
import { useLocale } from '../i18n/locale-context'
import { memberDetailsMessages } from '../i18n/member-details'
import { sectionMessages } from '../i18n/sections'
import { selfProfileMessages } from '../i18n/self-profile'
import {
  MemberDetailsError, MemberSectionClient, MemberSubjectClient, PassportPhotoClient,
  sectionFields, type MemberTransportFetch, type ProfileSubject,
} from '../lib/member-details'
import { normalizeMobile, splitMobile } from '../lib/mobile-number'
import { PassportPhotoPanel } from './PassportPhotoPanel'

type TextSection = 'additional' | 'travel' | 'emergency'
type Section = 'basic' | TextSection | 'photo'
type Context = { owner: string; send: MemberTransportFetch; session: string; paused: boolean; onDirty: (dirty: boolean) => void }
type Props = Context & { children: ReactNode; photoEnabled: boolean; familyEnabled: boolean }
const sections: TextSection[] = ['additional', 'emergency', 'travel']

export function SelfProfileSections({ owner, send, session, paused, photoEnabled, familyEnabled, children, onDirty }: Props) {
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

  const context = { owner, send, session, paused, lock, report }
  return <>
    {paused && <Skeleton className="account-page-skeleton" label={m.loading} />}
    <div hidden={paused}>
      <div className="profile-section-fields grid gap-5">
        <Card className="panel-card settings-card">
          <Card.Header>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Card.Title className="font-semibold">{t.form}</Card.Title>
              {familyEnabled && !paused && <FamilyLinkEntry />}
            </div>
          </Card.Header>
          <Card.Content className="profile-section-fields grid gap-5">
            <p>{t.intro}</p>
            <section aria-label={t.basic}><h2 className="mb-3 font-semibold">{t.basic}</h2>{!paused && children}</section>
            {failed ? <div role="alert"><p>{expired ? t.expired : t.failed}</p>
              <Button onPress={() => { setExpired(false); setFailed(false) }}>{m.retry}</Button></div>
              : !person ? <Skeleton label={m.loading} /> : sections.map(section => {
                const title = section === 'emergency' ? sectionMessages[locale].emergency : t[section]
                return <section key={section} aria-label={title} className="member-subsection">
                  <h2 className="font-semibold">{title}</h2>
                  <SectionEditor {...context} person={person} section={section} />
                </section>
              })}
          </Card.Content>
        </Card>
        {photoEnabled && person && <Card className="panel-card settings-card">
          <Card.Header><Card.Title className="font-semibold">{t.upload}</Card.Title></Card.Header>
          <Card.Content className="profile-section-fields grid gap-3">
            <SelfPhoto {...context} person={person} />
          </Card.Content>
        </Card>}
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

function SectionEditor({ section, person, lock, owner, send, session, paused, report }: EditorProps & { section: TextSection }) {
  const { locale, messages } = useLocale()
  const s = sectionMessages[locale]
  const t = selfProfileMessages[locale]
  const [editor, setEditor] = useState<Editor>()
  const [draft, setDraft] = useState<Record<string, string>>()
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
    setSaved(false)
    setInvalid(undefined)
    setValues(previous => ({ ...previous, [key]: next }))
  }
  function restore(keep: boolean) {
    if (!editor || !draft) return
    const next = keep ? { ...editor.original, ...draft } : editor.original
    setValues(next)
    setPhone(splitMobile(next.emergencyMobile ?? null))
    setDraft(undefined)
  }

  async function submit(clear = false) {
    if (!editor || paused || document.hidden || request.current || !canSubmit) return
    const invalidKey = !clear && !pending && fields.find(key => invalidValue(key, values[key]?.trim() ?? ''))
    if (invalidKey) {
      setInvalid(invalidKey)
      document.querySelector<HTMLInputElement>(`input[name="${invalidKey}"]`)?.focus()
      return
    }
    const attempt = new AbortController()
    request.current = attempt
    const { signal } = attempt
    setBusy(true)
    setProblem(undefined)
    setSaved(false)
    setInvalid(undefined)
    try {
      if (pending) await editor.client.reconcile(signal, null)
      else await editor.client.patch(clear ? Object.fromEntries(fields.map(k => [k, null])) : changes, editor.etag, signal, null)
      signal.throwIfAborted()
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
        setDraft(Object.fromEntries(Object.keys(changes).map(key => [key, values[key]])))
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

  if (paused) return null
  if (!editor) return problem ? <div role="alert"><p>{notices[problem]}</p>
    <Button onPress={() => setProblem(undefined)}>{m.retry}</Button></div> : <Skeleton label={m.loading} />
  if (draft && editor) return <>
    <p role="alert">{m.conflict}</p>
    <ul>{Object.keys(draft).map(key => <li key={key}>{s[key as keyof typeof s]}</li>)}</ul>
    <Button onPress={() => restore(true)}>{m.keep}</Button>
    <Button variant="secondary" onPress={() => restore(false)}>{m.latest}</Button>
  </>
  const label = pending ? s.reconcile : s.save
  return <>
    {problem && <p className="form-error" role="alert">{notices[problem]}</p>}
    {saved && <p role="status">{s.saved}</p>}
    {editor && !pending && <>
      <div className="member-text-fields grid min-w-0 gap-3">
        {fields.map(key => key === 'emergencyMobile'
          ? <MobileNumberField key={key} draft={phone} label={s.emergencyMobile} name={key}
            invalid={invalid === key} isDisabled={busy} onDirty={next => {
              setPhone(next)
              edit(key, normalizeMobile(next.number, next.country) ?? '')
            }} />
          : <TextField key={key} name={key} autoComplete="off" value={values[key] ?? ''}
            isInvalid={invalid === key} isDisabled={busy} onChange={value => edit(key, value)}>
            <Label>{s[key as keyof typeof s]}</Label><Input />
          </TextField>)}
      </div>
      {invalid && <p role="alert" className="form-error">{s[invalid as keyof typeof s]} · {t.invalid}</p>}
    </>}
    <div className="member-details-actions">
    <Button isDisabled={!canSubmit || (!!editor && !pending && !dirty)} isPending={busy}
      onPress={() => void submit()}>{label}</Button>
    {editor && !pending && Object.keys(editor.original).length > 0 &&
      <AlertDialog title={t.clearSection} description={t.confirmSection}
        trigger={<Button variant="secondary" isDisabled={!canSubmit}>{t.clearSection}</Button>}
        closeLabel={messages.security.cancel} cancelLabel={messages.security.cancel}
        confirmLabel={t.clearSection} onConfirm={() => submit(true)} />}
    </div>
  </>
}
