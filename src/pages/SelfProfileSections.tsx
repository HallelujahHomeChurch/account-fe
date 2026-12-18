import './profile-sections.css'
import { AlertDialog, Button, Card, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/auth-context'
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
type Props = Context & { children: ReactNode; photoEnabled: boolean; basicBusy: boolean; basicDirty: boolean }
const sections: Section[] = ['basic', 'additional', 'emergency', 'travel', 'photo']

export function SelfProfileSections(props: Props) {
  const { locale, messages } = useLocale()
  const t = selfProfileMessages[locale]
  const m = memberDetailsMessages[locale]
  const { paused, photoEnabled, basicBusy, basicDirty, children, onDirty } = props
  const mfa = useAuth().profile?.mfa
  const verified = mfa?.enabled && (!mfa.methods || mfa.methods.some(method => method.type === 'totp'))
  const [selected, select] = useState<Section>('basic')
  const [person, setPerson] = useState<ProfileSubject>()
  const [expired, setExpired] = useState(false)
  const [dirty, setDirty] = useState(false)
  const hiddenSince = useRef<number | undefined>(undefined)
  const title = (id: Section) => id === 'emergency' ? sectionMessages[locale].emergency : t[id]

  useLayoutEffect(() => {
    onDirty(dirty)
    return () => onDirty(false)
  }, [dirty, onDirty])

  // The access gate rechecks membership and the basic client rechecks the
  // session before unmasking. A new binding remounts this component.
  useLayoutEffect(() => {
    function clear() {
      setExpired(true)
      setDirty(false)
      select('basic')
      setPerson(undefined)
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
  }, [paused])

  function change(key: Section) {
    if (key === selected || (basicBusy && key !== 'basic') || paused || (dirty && !window.confirm(m.leave))) return
    setDirty(false)
    setExpired(false)
    select(key)
  }

  const options = sections.filter(id => id !== 'photo' || photoEnabled)
  const current = options.includes(selected) ? selected : 'basic'
  return <>
    {paused && <Skeleton className="account-page-skeleton" label={m.loading} />}
    <div hidden={paused}>
      <div className="profile-section-fields grid gap-4">
        <p>{t.intro}</p>
        <nav className="member-section-nav" aria-label={m.title}>
          {options.map(id => <Button key={id} variant={current === id ? 'primary' : 'secondary'}
            aria-pressed={current === id} isDisabled={basicBusy && id !== 'basic'} onPress={() => change(id)}>
            {title(id)}
          </Button>)}
        </nav>
        {expired && <p role="alert">{t.expired}</p>}
        {current === 'basic' ? !paused && children : <Card className="panel-card settings-card wrap-anywhere">
          <Card.Header><Card.Title>{title(current)}</Card.Title></Card.Header>
          <Card.Content className="profile-section-fields grid gap-3">
            {!verified ? <>
              <p>{t.mfa}</p>
              <Link className="underline" to="/security#mfa">{messages.security.enableMfa}</Link>
            </> : <SectionEditor key={current} section={current} person={person} paused={paused}
              owner={props.owner} send={props.send} session={props.session} setPerson={setPerson} onDirty={setDirty} />}
          </Card.Content>
        </Card>}
        {basicDirty && current !== 'basic' && <p role="status">{t.unsaved}</p>}
      </div>
    </div>
  </>
}

type Editor = { client: MemberSectionClient; original: Record<string, string>; etag: string | null }
type EditorProps = Context & {
  section: TextSection | 'photo'
  person?: ProfileSubject
  setPerson: (person?: ProfileSubject) => void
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

function SectionEditor({ section, person, setPerson, owner, send, session, paused, onDirty }: EditorProps) {
  const { locale, messages } = useLocale()
  const s = sectionMessages[locale]
  const t = selfProfileMessages[locale]
  const [code, setCode] = useState('')
  const [editor, setEditor] = useState<Editor>()
  const [draft, setDraft] = useState<Record<string, string>>()
  const [values, setValues] = useState<Record<string, string>>({})
  const [phone, setPhone] = useState(splitMobile(null))
  const [photo, setPhoto] = useState(() => section === 'photo' && person
    ? new PassportPhotoClient(send, owner, person, session) : undefined)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<'failed' | 'uncertain' | 'reread' | 'changed' | 'interrupted'>()
  const [saved, setSaved] = useState(false)
  const [invalid, setInvalid] = useState<string>()
  const request = useRef<AbortController | null>(null)
  const fields = section === 'photo' ? [] : sectionFields[section]
  const changes = Object.fromEntries(fields.filter(k => values[k] !== undefined && values[k].trim() !== (editor?.original[k] ?? ''))
    .map(k => [k, values[k].trim() || null]))
  const dirty = !!draft || !!Object.keys(changes).length
  const pending = editor?.client.hasPendingWrite
  const canSubmit = !paused && !busy && /^\d{6}$/.test(code)
  const notices = { ...s, ...t }
  const m = memberDetailsMessages[locale]
  useLayoutEffect(() => {
    if (!photo) onDirty(dirty || !!pending)
  }, [dirty, pending, onDirty, photo])
  useLayoutEffect(() => () => request.current?.abort(), [])
  useLayoutEffect(() => {
    if (paused) setCode('')
  }, [paused])

  function lock() {
    setPerson(undefined)
    setDraft(undefined)
    setPhoto(undefined)
    setEditor(undefined)
    setValues({})
    setPhone(splitMobile(null))
    setProblem('failed')
    onDirty(false)
  }
  function edit(key: string, next: string) {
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
    if (paused || document.hidden || request.current || !canSubmit) return
    const invalidKey = !clear && !pending && fields.find(key => invalidValue(key, values[key]?.trim() ?? ''))
    if (invalidKey) {
      setInvalid(invalidKey)
      document.querySelector<HTMLInputElement>(`input[name="${invalidKey}"]`)?.focus()
      return
    }
    const attempt = new AbortController()
    request.current = attempt
    const { signal } = attempt
    setCode('')
    setBusy(true)
    setProblem(undefined)
    setSaved(false)
    setInvalid(undefined)
    try {
      if (!person) {
        const directory = new MemberSubjectClient(send, owner)
        const rows = await directory.subjects(code, signal, session)
        signal.throwIfAborted()
        if (directory.binding !== session || rows.length !== 1 || rows[0].kind !== 'self') throw new Error()
        setPerson(rows[0])
        if (section === 'photo') setPhoto(new PassportPhotoClient(send, owner, rows[0], session))
        return
      }
      if (section === 'photo') return
      if (!editor) {
        const client = new MemberSectionClient(send, owner, { purpose: 'member_edit', subjectId: person.subjectId, section }, session)
        const result = await client.read(fields, signal, code)
        signal.throwIfAborted()
        if (client.binding !== session) throw new Error()
        setEditor({ client, original: result.values, etag: result.etag })
        setValues(result.values)
        setPhone(splitMobile(result.values.emergencyMobile ?? null))
        return
      }
      if (pending) await editor.client.reconcile(signal, code)
      else await editor.client.patch(clear ? Object.fromEntries(fields.map(k => [k, null])) : changes, editor.etag, signal, code)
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

  if (photo) return <PassportPhotoPanel client={photo} person={s.self} onLocked={lock}
    selfService paused={paused} onDirty={onDirty} />
  if (paused) return null
  if (draft && editor) return <>
    <p role="alert">{m.conflict}</p>
    <ul>{Object.keys(draft).map(key => <li key={key}>{s[key as keyof typeof s]}</li>)}</ul>
    <Button onPress={() => restore(true)}>{m.keep}</Button>
    <Button variant="secondary" onPress={() => restore(false)}>{m.latest}</Button>
  </>
  const label = !person ? t.unlock : pending ? s.reconcile : editor ? s.save : s.read
  return <>
    <p>{t.verify}</p>
    {problem && <p className="form-error" role="alert">{notices[problem]}</p>}
    {saved && <p role="status">{s.saved}</p>}
    {editor && !pending && <>
      <p>{t.clearField}</p>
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
    <TextField value={code} onChange={setCode} isDisabled={busy}>
      <Label>{s.code}</Label>
      <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} />
    </TextField>
    <Button isDisabled={!canSubmit || (!!editor && !pending && !dirty)} isPending={busy}
      onPress={() => void submit()}>{label}</Button>
    {editor && !pending && Object.keys(editor.original).length > 0 &&
      <AlertDialog title={t.clearSection} description={t.confirmSection}
        trigger={<Button variant="secondary" isDisabled={!canSubmit}>{t.clearSection}</Button>}
        closeLabel={messages.security.cancel} cancelLabel={messages.security.cancel}
        confirmLabel={t.clearSection} onConfirm={() => submit(true)} />}
  </>
}
