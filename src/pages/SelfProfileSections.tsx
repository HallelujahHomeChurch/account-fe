import type { PassportReading } from '../lib/passport-mrz'
import './profile-sections.css'
import { AlertDialog, Button, Card, DatePicker, Dialog, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { BookUser, UsersRound, UserRound } from 'lucide-react'
import { familyLinkMessages } from '../i18n/family-links'
import { relationshipLabel } from '../i18n/family-relationship'
import { memberDeadline } from '../lib/member-deadline'
import { FamilyLinks } from './FamilyLinks'
import { FamilyContactPicker } from '../components/FamilyContactPicker'
import { PassportCountrySelect } from '../components/PassportCountrySelect'
import { useAuth } from '../auth/auth-context'
import { passportPhotoMessages } from '../i18n/passport-photo'
import { memberCardMessages, passportClearMessages } from '../i18n/member-cards'
import { familyMessages } from '../i18n/family'
import { MobileNumberField } from '../components/MobileNumberField'
import { useLocale } from '../i18n/locale-context'
import { memberDetailsMessages } from '../i18n/member-details'
import { sectionMessages } from '../i18n/sections'
import { selfProfileMessages } from '../i18n/self-profile'
import {
  FamilyContactClient, type FamilyContacts, MemberDetailsError, MemberSectionClient, MemberSubjectClient, PassportPhotoClient,
  sectionFields, selfEmergencyFields, selfTravelFields, type MemberTransportFetch, type ProfileSubject,
} from '../lib/member-details'
import { isPossibleMobile, normalizeMobile, splitMobile } from '../lib/mobile-number'
import { PassportPhotoPanel, type PhotoClearControls, type PhotoClearHandle, type PhotoClearState } from './PassportPhotoPanel'

const passportCountries = ['nationality', 'issuingCountry'] as const
type TextSection = 'additional' | 'travel' | 'emergency'
type Section = 'basic' | TextSection | 'photo'
export type SectionResult = 'unchanged' | 'saving' | 'saved' | 'uncertain' | 'failed' | 'conflict'
type SectionFeedback = { onResult?: (section: TextSection, result: SectionResult, explicitSave: boolean) => void }
type Context = SectionFeedback & { owner: string; send: MemberTransportFetch; session: string; paused: boolean; onDirty: (dirty: boolean) => void }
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
type GenderFill = { onSaving?: (value: boolean) => void; basicBusy?: boolean; fillGender?: (gender: NonNullable<PassportReading["gender"]>) => void }
type Props = Context & GenderFill & { renderBasic: (slots?: PersonalSlots) => ReactNode; photoEnabled: boolean; familyEnabled: boolean }


// Keep the original registration return state and leave the draft guard alone.
function jumpToCard(event: MouseEvent<HTMLAnchorElement>) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return
  const target = document.getElementById(event.currentTarget.hash.slice(1))
  if (!target) return
  event.preventDefault()
  target.focus({preventScroll:true})
  target.scrollIntoView?.({block:'start'})
}

export function SelfProfileSections({ owner, send, session, paused, photoEnabled, familyEnabled, renderBasic, onDirty, onSaving, fillGender, basicBusy, onResult }: Props) {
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

  // Discard expired drafts, then reload from the server once access and the basic session are verified again.
  useLayoutEffect(() => {
    if (expired && !paused && !document.hidden) {
      setExpired(false)
      setFailed(false)
    }
  }, [expired, paused])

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
  const [familyRevision, setFamilyRevision] = useState(0)
  const refreshFamily = useCallback(() => setFamilyRevision(n => n + 1), [])
  const [pending, setPending] = useState(0)

  const familyCard = client && !paused && <FamilyLinks client={client} contacts={contacts} onPendingChange={setPending} onMutation={refreshFamily} />
  const cards = memberCardMessages[locale]
  const retry = () => { setExpired(false); setFailed(false) }
  return <>
    {paused && <Skeleton className="account-page-skeleton" label={m.loading} />}
    <div hidden={paused}>
      <div className="profile-section-fields grid gap-5">
        <div>
          <p className="text-sm text-[var(--color-muted)]">{cards.intro}</p>
          <div className="member-jumps">
            {(person || failed) && <a onClick={jumpToCard} href="#personal"><UserRound size={16} />{cards.title}</a>}
            {client && (person || failed) && <a onClick={jumpToCard} href="#family"><UsersRound size={16} />
              {familyMessages[locale].members}{pending > 0 && <span className="status-pill">{pending}</span>}
            </a>}
            {(person || failed) && <a onClick={jumpToCard} href="#passport"><BookUser size={16} />{cards.documents}</a>}
          </div>
        </div>
        {failed && <div role="alert" className="grid justify-items-start gap-2">
          <p>{expired ? t.expired : t.failed}</p>
          <Button onPress={retry}>{m.retry}</Button>
        </div>}
        {/* Remount on loss of authority so no protected values survive in the fallback. */}
        {person || failed ? <MemberCards key={person?.subjectId ?? 'unavailable'}
          owner={owner} send={send} session={session} person={person} paused={paused}
          lock={lock} report={report} onSaving={onSaving} basicBusy={basicBusy} onResult={onResult} fillGender={fillGender} renderBasic={renderBasic} familyCard={familyCard} familyRevision={familyRevision}
          contacts={contacts} photoEnabled={photoEnabled} retry={retry} /> : <Skeleton label={m.loading} />}
      </div>
    </div>
  </>
}

type Editor = { client: MemberSectionClient; original: Record<string, string>; etag: string | null }
type EditorProps = Omit<Context, 'onDirty'> & {
  person: ProfileSubject | undefined
  lock: () => void
  report: (section: Section, dirty: boolean) => void
}

function SelfPhoto({ send, owner, person, session, paused, lock, report, apply, scanDisabled, scanRevision, clearControls }: EditorProps & {clearControls:PhotoClearControls;apply: (reading:PassportReading)=>void;scanDisabled:boolean;scanRevision:number}) {
  const { locale } = useLocale()
  const [client, setClient] = useState<PassportPhotoClient>()
  const onDirty = useCallback((value: boolean) => report('photo', value), [report])
  useEffect(() => {
    if (!person || paused || client) return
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
    selfService clearControls={clearControls} apply={apply} scanRevision={scanRevision} scanDisabled={scanDisabled} paused={paused} onDirty={onDirty} /> : <Skeleton label={memberDetailsMessages[locale].loading} />
}

const fieldLimits: Record<string, number> = {
  passportFamilyName: 128, passportGivenName: 128, passportAlias: 128, nationality: 96, passportNumber: 64,
  passportExpiry: 10, issuingCountry: 96, birthDate: 10, address: 256,
  emergencyName: 128, emergencyMobile: 16, emergencyRelationship: 64, emergencyLinkId: 36,
}
function invalidValue(key: string, value: string) {
  if (!value) return false
  if (key === 'emergencyMobile') return !isPossibleMobile(value)
  if (key === 'birthDate' || key === 'passportExpiry') {
    const date = new Date(value)
    return !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) ||
      date.getUTCFullYear() < 1 || date.toISOString().slice(0, 10) !== value
  }
  return [...value].length > fieldLimits[key] || /\p{Cc}/u.test(value)
}

type PassportConfirmation = {
  photo?: string
  fields?: string
  target?: 'photo' | 'fields'
}

function MemberCards({onSaving, basicBusy, fillGender, renderBasic, familyCard, familyRevision, photoEnabled, contacts, retry, ...context}: EditorProps & GenderFill & {
  renderBasic: Props['renderBasic']; familyCard: ReactNode; familyRevision: number; photoEnabled: boolean; retry: () => void; contacts?: FamilyContacts
}) {
  const {locale, messages} = useLocale()
  const cards = memberCardMessages[locale]
  const labels = sectionMessages[locale]
  const self = selfProfileMessages[locale]
  const family = useAuth().api.family
  const extra = useSectionEditor(context, 'additional')
  const emergency = useSectionEditor(context, 'emergency', contacts, familyRevision)
  const travel = useSectionEditor(context, 'travel')
  const busy = extra.busy || emergency.busy
  const saving = busy || travel.busy
  const clearCopy = passportClearMessages[locale]
  const [photoState, setPhotoState] = useState<PhotoClearState>()
  const photoHandle = useRef<PhotoClearHandle>(null)
  const [confirmation, setConfirmation] = useState<PassportConfirmation>()
  const photo = photoEnabled ? photoState?.version : undefined
  const fields = travel.clearVersion
  const blocked = context.paused || travel.busy || travel.pending || !!(photoEnabled && photoState?.busy)
  // MemberCards and its parent are keyed by subject and session. Never
  // transfer confirmation to the remaining target if either version changes.
  const valid = confirmation && !blocked && confirmation.photo === photo && confirmation.fields === fields
  // The trigger may disappear after either a write or natural photo expiry.
  // Recover only lost focus while the same subject is visible.
  const returnFocus = useRef(false)
  useLayoutEffect(() => {
    if (confirmation && !valid) {
      returnFocus.current = !context.paused
      setConfirmation(undefined)
    }
  }, [confirmation, valid, context.paused])
  useEffect(() => {
    if (context.paused) returnFocus.current = false
    if (!returnFocus.current || blocked || confirmation) return
    const frame = requestAnimationFrame(() => {
      returnFocus.current = false
      if (document.hidden) return
      const target = document.getElementById('passport-clear') ?? document.getElementById('passport')
      if (!target || (document.activeElement !== document.body && document.activeElement !== target)) return
      target.focus({preventScroll:true})
      // Rotation can switch the scroll container while the dialog is open.
      target.scrollIntoView?.({block:'nearest', inline:'nearest'})
    })
    return () => cancelAnimationFrame(frame)
  }, [blocked, confirmation, context.paused])
  function cancelClear() {
    returnFocus.current = !document.hidden
    setConfirmation(undefined)
  }
  function confirmClear() {
    if (!valid || !confirmation.target) return
    setConfirmation(undefined)
    returnFocus.current = !document.hidden
    if (document.hidden || (photo && !photoHandle.current?.matches(photo))) return
    if (confirmation.target === 'photo' && photo) photoHandle.current?.remove()
    if (confirmation.target === 'fields' && fields) travel.clearFields()
  }
  useLayoutEffect(() => {
    onSaving?.(saving)
    return () => onSaving?.(false)
  }, [onSaving, saving])
  function apply(reading:PassportReading) {
    travel.fill(reading)
    if (reading.birth && extra.ready && !extra.busy) extra.fill(reading)
    if (reading.gender) fillGender?.(reading.gender)
  }
  return <>
    <Card id="personal" tabIndex={-1} className="panel-card settings-card">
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
            {emergency.syncCard ?? <div className="member-contact-grid">
              {emergency.field('emergencyName')}{emergency.field('emergencyRelationship')}{emergency.field('emergencyMobile')}
            </div>}
            {emergency.feedback}
          </section>,
          busy, dirty: extra.changed || emergency.changed,
          validate: () => extra.validate() && emergency.validate(),
          save: () => {extra.save(); emergency.save()},
        })}
      </Card.Content>
    </Card>
    {familyCard}
    <Card id="passport" tabIndex={-1} className="panel-card settings-card">
      <Card.Header><Card.Title className="member-card-title"><BookUser/>{cards.documents}</Card.Title></Card.Header>
      <Card.Content className="grid min-w-0 gap-4">
        {photoEnabled && context.person && <section className="grid gap-4">
          <h3>{self.photo}</h3><SelfPhoto {...context} apply={apply} clearControls={{onPhotoState:setPhotoState, handle:photoHandle}}
            scanRevision={travel.scanRevision} scanDisabled={!!confirmation || !travel.ready || travel.busy || extra.loading || busy || !!basicBusy} />
        </section>}
        <section className="grid gap-4" aria-label={self.travel}>
          <p>{cards.help}</p>
          <div className="member-text-fields grid min-w-0 gap-4">
            {['passportName','passportAlias','passportNumber','passportExpiry','nationality','issuingCountry'].map(key =>
              <div key={key} className="min-w-0">{travel.field(key)}</div>)}
          </div>
          {travel.feedback}
          <div className="member-details-actions">
            {!context.person && <Button variant="secondary" onPress={retry}>{memberDetailsMessages[locale].retry}</Button>}
            {(photo || fields) && <Button id="passport-clear" variant="ghost" isDisabled={blocked}
              aria-label={clearCopy.title} onPress={() => setConfirmation({
                fields, photo, target: fields && photo ? undefined : photo ? 'photo' : 'fields',
              })}>{memberDetailsMessages[locale].remove}…</Button>}
            {valid && <Dialog isOpen isDismissable={false} closeLabel={messages.security.cancel}
              onOpenChange={open => { if (!open) cancelClear() }}
              title={photo && fields ? clearCopy.title : photo ? clearCopy.deleteTitle : clearCopy.clearTitle}>
              {photo && fields && <fieldset className="grid" aria-label={clearCopy.title}>
                {(['photo','fields'] as const).map(target =>
                  <label key={target} className="flex min-h-11 items-center gap-2">
                    <input type="radio" name="passport-clear" checked={confirmation.target === target}
                      onChange={() => setConfirmation({...confirmation, target})} />
                    {clearCopy[target]}
                  </label>)}
              </fieldset>}
              <div id="passport-clear-effect" aria-live="polite">
                {confirmation.target === 'photo' && <p>{clearCopy.keepText}</p>}
                {confirmation.target === 'fields' && <p>{clearCopy.keepPhoto}{travel.changed && ' ' + clearCopy.discard}</p>}
              </div>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <Button autoFocus variant="secondary" onPress={cancelClear}>{messages.security.cancel}</Button>
                <Button variant="danger" aria-describedby="passport-clear-effect" isDisabled={!confirmation.target} onPress={confirmClear}>
                  {confirmation.target === 'photo' ? passportPhotoMessages[locale].remove :
                    confirmation.target === 'fields' ? clearCopy.clear : memberDetailsMessages[locale].remove}
                </Button>
              </div>
            </Dialog>}
            {travel.ready && <Button isDisabled={travel.busy || !travel.canSave} onPress={() => {if (travel.validate()) travel.save()}}>{cards.savePassport}</Button>}
          </div>
        </section>
      </Card.Content>
    </Card>
  </>
}

function useSectionEditor({person, lock, owner, send, session, paused, report, onResult}: EditorProps,
  section: TextSection, contacts?: FamilyContacts, familyRevision = 0) {
  const family = useAuth().api.family
  type Preview = {name:string; mobile:string; relationship?:string}
  const selectedPreview = useRef<Preview | undefined>(undefined)
  const [preview, setPreview] = useState<Preview | null>()
  const [refresh, setRefresh] = useState(0)
  const { locale, messages } = useLocale()
  const c = memberCardMessages[locale]
  const s = sectionMessages[locale]
  const t = selfProfileMessages[locale]
  const explicitSave = useRef(false)
  const result = useCallback((value: SectionResult) => {
    onResult?.(section, value, explicitSave.current)
    if (value !== 'saving') explicitSave.current = false
  }, [section, onResult])
  const [editor, setEditor] = useState<Editor>()
  const [expectedVersion, setExpectedVersion] = useState<string>()
  const touched = useRef(new Set<string>())
  const [scanRevision, setScanRevision] = useState(0)
  const clearing = useRef(false)
  const [preservedDraft, setDraft] = useState<{ edits: Record<string,string>; omitted: string[] }>()
  // Offer the preserved changes only after a conflicting read, never during verification.
  const draft = expectedVersion ? undefined : preservedDraft
  const [values, setValues] = useState<Record<string, string>>({})
  const [phone, setPhone] = useState(splitMobile(null))
  const [writing, setWriting] = useState<'patch' | 'reconcile'>()
  const [problem, setProblem] = useState<'failed' | 'uncertain' | 'reread' | 'changed' | 'interrupted' | 'contactFailed' | 'verify'>()
  const [saved, setSaved] = useState(false)
  const [invalid, setInvalid] = useState<string>()
  const request = useRef<AbortController | null>(null)
  const fields = section === 'travel' ? selfTravelFields : section === 'emergency' ? selfEmergencyFields : sectionFields[section]
  const passportName = values.passportName ?? [values.passportFamilyName, values.passportGivenName].filter(Boolean).join(', ')
  const nameParts = passportName.split(/[,，]/).map(part => part.trim())
  const invalidName = values.passportName !== undefined && !!passportName.trim() &&
    (nameParts.length !== 2 || !nameParts[0] || !nameParts[1])
  const changes = Object.fromEntries(fields.filter(k => values[k] !== undefined && values[k].trim() !== (editor?.original[k] ?? ''))
    .map(k => [k, values[k].trim() || null]))
  const dirty = !!draft || invalidName || !!Object.keys(changes).length
  const newPassport = section === 'travel' && editor?.etag === null
  const confirmNationality = newPassport && !dirty && passportCountries.every(key => values[key] === undefined)
  // The client also marks the receipt pending while a normal PUT is in flight.
  const pending = writing === 'reconcile' || (!writing && editor?.client.hasPendingWrite)
  const busy = !!writing || (!!expectedVersion && !problem)
  const canSubmit = !paused && !busy
  const notices = { ...s, ...t }
  const m = memberDetailsMessages[locale]
  useLayoutEffect(() => {
    report(section, dirty || !!pending || !!expectedVersion || busy)
  }, [dirty, pending, expectedVersion, busy, report, section])
  useLayoutEffect(() => () => request.current?.abort(), [])
  useLayoutEffect(() => {
    if (paused) explicitSave.current = false
  }, [paused])
  useEffect(() => {
    if (!person || paused || (editor && !expectedVersion) || problem) return
    const attempt = new AbortController()
    const client = new MemberSectionClient(send, owner, { purpose: 'member_edit', subjectId: person.subjectId, section }, session)
    void client.read(fields, attempt.signal, null).then(current => {
      attempt.signal.throwIfAborted()
      if (client.binding !== session) return lock()
      setEditor({ client, original: current.values, etag: current.etag })
      setValues(current.values)
      setPhone(splitMobile(current.values.emergencyMobile ?? null))
      if (expectedVersion) {
        setExpectedVersion(undefined)
        if (current.etag === expectedVersion) {
          if (clearing.current) touched.current.clear()
          if (current.values.emergencyLinkId) setRefresh(n => n + 1)
          setDraft(undefined)
          setSaved(!explicitSave.current)
          result('saved')
        } else {
          setProblem('changed')
          result('conflict')
        }
      }
    }).catch(error => {
      if (attempt.signal.aborted) return
      if (error instanceof MemberDetailsError && [401, 403].includes(error.status)) lock()
      else {
        if (expectedVersion) {
          resetEditor()
          result('uncertain')
        }
        setProblem(expectedVersion ? 'verify' : 'failed')
      }
    })
    return () => attempt.abort()
  }, [paused, person, session, owner, section, send, editor, problem, lock, fields, expectedVersion, result])
  function resetEditor() {
    setPreview(undefined)
    setEditor(undefined)
    setValues({})
    setPhone(splitMobile(null))
  }
  function edit(key: string, next: string) {
    touched.current.add(key)
    update(key, next)
  }
  function update(key: string, next: string) {
    result('unchanged')
    setProblem(undefined)
    setSaved(false)
    setInvalid(undefined)
    setValues(previous => ({ ...previous, [key]: next }))
  }
  function restore(keep: boolean) {
    if (!editor || !draft) return
    if (!keep) touched.current.clear()
    setProblem(undefined)
    result('unchanged')
    setPreview(undefined)
    const next = keep ? { ...editor.original, ...draft.edits } : editor.original
    if (keep && section === 'emergency') {
      if (draft.edits.emergencyLinkId) {
        for (const key of sectionFields.emergency) next[key] = ''
      } else next.emergencyLinkId = ''
    }
    // Suppress defaults again on a new record, never clear a concurrently saved value.
    if (keep && !editor.etag) for (const key of draft.omitted) next[key] = ''
    setValues(next)
    setPhone(splitMobile(next.emergencyMobile ?? null))
    setDraft(undefined)
  }

  const ready = !!editor && !draft && !pending
  const changed = ready && dirty
  const link = ready && section === 'emergency' ? values.emergencyLinkId : ''
  const sync = familyLinkMessages[locale]
  // Only an opaque link is editable. A preview is transient and must be
  // re-authorized after leaving the page, changing family settings or expiry.
  const loadContact = useCallback(async (id: string, signal: AbortSignal) => {
    if (!contacts || !family || id === 'unavailable') return null
    const [value, links] = await memberDeadline(signal, scoped =>
      Promise.all([contacts.get(id, scoped), family.listFamilyLinks(scoped)]))
    const row = links.items.find(item => item.linkId === id && item.state === 'linked')
    return row ? {...value, relationship:relationshipLabel(locale,row.relationship)} : null
  }, [contacts, family, locale])
  useLayoutEffect(() => {
    const selected = selectedPreview.current
    selectedPreview.current = undefined
    if (!link || paused) { setPreview(undefined); return }
    if (selected) { setPreview(selected); return }
    const request = new AbortController()
    setPreview(undefined)
    void loadContact(link,request.signal).catch(() => null).then(result => {
      if (!request.signal.aborted) setPreview(result)
    })
    return () => request.abort()
  }, [link, paused, loadContact, refresh, familyRevision])
  // Reading the saved section resolves the current public ID, which can
  // change even when the peer's permission is still valid.
  const refreshLink = useCallback(() => {
    setSaved(false)
    setProblem(undefined)
    if (!dirty && !request.current) {
      setValues({})
      setEditor(undefined)
    } else setRefresh(n => n+1)
  }, [dirty])
  const previousFamily = useRef(familyRevision)
  useLayoutEffect(() => {
    const changedFamily = previousFamily.current !== familyRevision
    previousFamily.current = familyRevision
    if (!link || busy) return
    if (paused && dirty) return
    if (paused || changedFamily) { refreshLink(); return }
  }, [link, paused, busy, familyRevision, refreshLink, dirty])

  // A periodic check must not unmount the card, move focus, or replace a
  // draft. Use a separate client so a late read cannot change the write etag.
  useLayoutEffect(() => {
    if (!link || !person || paused || busy) return
    let active: AbortController | undefined
    async function sync(subject: ProfileSubject) {
      if (document.hidden || request.current || active) return
      const attempt = new AbortController()
      active = attempt
      const signal = attempt.signal
      try {
        let replacement: Editor | undefined
        if (!dirty) {
          const client = new MemberSectionClient(send, owner, {
            purpose: 'member_edit', subjectId: subject.subjectId, section: 'emergency',
          }, session)
          const next = await client.read(selfEmergencyFields, signal, null)
          if (signal.aborted) return
          if (client.binding !== session) return lock()
          if (next.values.emergencyLinkId !== link) {
            // A different source must never inherit the old preview.
            setSaved(false)
            setPreview(undefined)
            setEditor({client, original:next.values, etag:next.etag})
            setValues(next.values)
            setPhone(splitMobile(next.values.emergencyMobile ?? null))
            return
          }
          if (next.etag !== editor?.etag) replacement = {client, original:next.values, etag:next.etag}
        }
        const next = await loadContact(link,signal).catch(() => null)
        if (signal.aborted) return
        if (replacement) setEditor(replacement)
        setPreview(previous => previous && next && previous.name === next.name &&
          previous.mobile === next.mobile && previous.relationship === next.relationship ? previous : next)
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof MemberDetailsError && [401,403].includes(error.status)) return lock()
        setPreview(null)
      } finally {
        active = undefined
      }
    }
    const timer = window.setInterval(() => void sync(person),60_000)
    return () => { clearInterval(timer); active?.abort() }
  }, [link, person, paused, busy, dirty, editor?.etag, send, owner, session, lock, loadContact, refresh, familyRevision])
  function validate() {
    if (!changed) return true
    if (link && !preview) {
      setProblem('contactFailed')
      result('failed')
      return false
    }
    const invalidKey = invalidName ? 'passportName' : fields.find(key => key in changes && invalidValue(key, values[key]?.trim() ?? ''))
    if (!invalidKey) return true
    const target = invalidKey === 'passportFamilyName' || invalidKey === 'passportGivenName' ? 'passportName' : invalidKey
    setInvalid(target)
    document.querySelector<HTMLInputElement>(`input[name="${target}"]`)?.focus()
    return false
  }
  function chooseContact(id: string, value?: Preview) {
    setProblem(undefined)
    result('unchanged')
    selectedPreview.current = value
    setPreview(undefined)
    setValues({emergencyLinkId:id, emergencyName:'', emergencyMobile:'', emergencyRelationship:''})
    setPhone(splitMobile(null))
    setInvalid(undefined)
    setSaved(false)
    setRefresh(n => n+1)
  }
  function preserveDraft() {
    if (!editor || !dirty) return
    const edits = Object.fromEntries(Object.keys(changes).map(key => [key, values[key]]))
    if (invalidName) edits.passportName = passportName
    const omitted = section === 'travel' && !editor.etag
      ? passportCountries.filter(key => values[key] === '') : []
    setDraft({edits, omitted})
  }
  async function submit(clear = false) {
    if (!editor || paused || document.hidden || request.current || !canSubmit) return
    const attempt = new AbortController()
    request.current = attempt
    const { signal } = attempt
    if (!pending) {
      clearing.current = clear
      if (section === 'travel') setScanRevision(value => value + 1)
    }
    explicitSave.current = !pending && !clear
    setWriting(pending ? 'reconcile' : 'patch')
    result('saving')
    setProblem(undefined)
    setSaved(false)
    setInvalid(undefined)
    try {
      if (link && !pending && !clear) {
        const latest = await loadContact(link,signal).catch(() => null)
        if (signal.aborted) return
        setPreview(latest)
        if (!latest || document.hidden) {
          setProblem('contactFailed')
          result('failed')
          return
        }
      }
      // Defaults belong only to the first write. Never replay them over a concurrent edit.
      const patch = {...changes}
      if (confirmNationality) patch.nationality = 'TW'
      else if (newPassport && Object.keys(changes).some(key => key !== 'nationality' && key !== 'issuingCountry')) {
        for (const key of passportCountries) {
          if (values[key] === undefined) patch[key] = 'TW'
        }
      }
      const receipt = pending
        ? await editor.client.reconcile(signal, null)
        : await editor.client.patch(clear ? Object.fromEntries(fields.map(k => [k, null])) : patch, editor.etag, signal, null)
      signal.throwIfAborted()
      // A receipt acknowledges a particular revision. A concurrent edit may
      // already have superseded it by the time we refresh the editor.
      preserveDraft()
      setExpectedVersion('"' + receipt.version + '"')
      // Keep the submitted fields mounted and locked until the version is verified.
      if (pending || clear) resetEditor()
    } catch (error) {
      if (signal.aborted) return
      if (editor.client.hasPendingWrite) {
        result('uncertain')
        return setProblem('uncertain')
      }
      if (error instanceof MemberDetailsError && [401, 403].includes(error.status)) return lock()
      // A failed write may have raced a newer edit. Preserve only local
      // changes and require a fresh read plus an explicit merge decision.
      preserveDraft()
      result(error instanceof MemberDetailsError && [409, 412].includes(error.status) ? 'conflict' : 'failed')
      resetEditor()
      setProblem(pending ? 'reread' : 'changed')
    } finally {
      request.current = null
      if (!signal.aborted) setWriting(undefined)
    }
  }

  const title = section === 'emergency' ? s.emergency : section === 'travel' ? t.travel : c.birth + ' / ' + c.address
  const fieldLabel = (key:string) => key === 'emergencyLinkId' ? s.emergency : key === 'passportAlias' ? c.passportAlias : key === 'passportName' ? c.passportName : s[key as keyof typeof s]
  // A manual draft may now replace a family source added on another device.
  // Name that change before offering the choice and again before the write.
  const savedFamilyContact = section === 'emergency' && !!editor?.original.emergencyLinkId
  const manualConflict = savedFamilyContact && !!draft && !draft.edits.emergencyLinkId
  const feedback = !person ? <p className="text-sm">{title} · {t.failed}</p> : !editor ? problem ? <div role="alert"><p>{title} · {notices[problem]}</p>
    <Button onPress={() => setProblem(undefined)}>{m.retry}</Button></div> : <Skeleton label={m.loading} />
    : draft ? <>
      <p role="alert">{manualConflict ? t.familySourceConflict : m.conflict}</p>
      <ul>{Object.keys(draft.edits).map(key => <li key={key}>{fieldLabel(key)}</li>)}</ul>
      <Button onPress={() => restore(true)}>{manualConflict ? t.keepManual : m.keep}</Button>
      <Button variant="secondary" onPress={() => restore(false)}>{m.latest}</Button>
    </> : <>
      {savedFamilyContact && changes.emergencyLinkId === null && <p role="status">{t.stopContactSync}</p>}
      {confirmNationality && <p className="text-sm text-[var(--color-muted)]">{t.nationalityOnly}</p>}
      {problem && <p className="form-error" role="alert">{notices[problem]}</p>}
      {invalid && invalid !== 'emergencyMobile' && <p role="alert" className="form-error">{invalid === 'passportName' ? c.help : fieldLabel(invalid) + ' · ' + t.invalid}</p>}
      {saved && <p role="status">{title} · {s.saved}</p>}
      {pending && <Button isDisabled={!canSubmit} onPress={() => void submit()}>{s.reconcile}</Button>}
    </>

  function field(key: string) {
    if (!ready || paused) return null
    if (key === 'passportName') return <TextField name={key} autoComplete="off" value={passportName}
      isInvalid={invalid === key} isDisabled={busy} onChange={value => {
        // Never infer name boundaries from spaces or hyphens.
        const [family = '', given = ''] = value.split(/[,，]/)
        edit('passportName', value)
        edit('passportFamilyName', family.trim())
        edit('passportGivenName', given.trim())
      }}>
      <Label>{c.passportName}</Label><Input placeholder="LIN, YI-EN" />
    </TextField>
    if (key === 'emergencyMobile') return <MobileNumberField draft={phone} label={c.phone} name={key}
      invalid={invalid === key} isDisabled={busy} onDirty={next => {
        setPhone(next)
        edit(key, normalizeMobile(next.raw, next.region, 'emergency') ?? '')
      }} />
    if (key === 'birthDate' || key === 'passportExpiry') {
      const label = key === 'birthDate' ? c.birth : c.expiry
      return <DatePicker quickNavigation label={label} value={values[key] || null} isDisabled={busy}
        labels={{calendar:label, previous:c.previous, next:c.next}} onChange={value => edit(key,value ?? '')} />
    }
    if (key === 'nationality' || key === 'issuingCountry') {
      const issuer = key === 'issuingCountry'
      return <PassportCountrySelect label={issuer ? c.issuer : s.nationality} disabled={busy}
        value={values[key] ?? (!editor?.etag ? 'TW' : '')} onChange={value => edit(key,value)}/>
    }
    const labels:Record<string,string> = {address:c.address, emergencyName:c.contactName, passportAlias:c.passportAlias, emergencyRelationship:c.emergencyRelationship}
    return <TextField name={key} autoComplete="off" value={values[key] ?? ''}
      isInvalid={invalid === key} isDisabled={busy} onChange={value => edit(key, value)}>
      <Label>{labels[key] ?? s[key as keyof typeof s]}</Label><Input />
    </TextField>
  }
  const syncCard = link ? <div className="grid min-w-0 gap-2 wrap-anywhere">
    {preview === undefined ? <Skeleton label={m.loading}/> : preview ? <>
      <div className="flex flex-wrap items-center gap-2">
        <strong><bdi>{preview.name}</bdi></strong>
        {preview.relationship && <bdi className="text-sm text-[var(--color-muted)]">{preview.relationship}</bdi>}
      </div>
      <bdi dir="ltr">{preview.mobile}</bdi>
      <p className="text-sm text-[var(--color-muted)]">{changed ? sync.willSync : sync.synced}</p>
    </> : <p role="alert">{sync.syncUnavailable}</p>}
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" isDisabled={busy} onPress={() => chooseContact('')}>{sync.manual}</Button>
      <Button variant="ghost" isDisabled={busy} onPress={refreshLink}>{sync.refreshContact}</Button>
    </div>
  </div> : null
  function fill(reading:PassportReading) {
    if (!ready || paused || busy) return
    const untouched = (key:string) => !values[key] && !touched.current.has(key)
    if (section === 'additional' && untouched('birthDate') && reading.birth) update('birthDate',reading.birth)
    if (section !== 'travel') return
    if (untouched('passportName') && !passportName && !values.passportFamilyName && !values.passportGivenName) {
      update('passportName',reading.family+', '+reading.given)
      update('passportFamilyName',reading.family)
      update('passportGivenName',reading.given)
    }
    if (untouched('passportNumber')) update('passportNumber',reading.number)
    if (untouched('passportExpiry')) update('passportExpiry',reading.expiry)
    if (untouched('issuingCountry') && reading.issuer) update('issuingCountry',reading.issuer)
    if (untouched('nationality') && reading.nationality) update('nationality',reading.nationality)
  }
  // Suggested countries can be explicitly confirmed without making a pristine form dirty.
  const canSave = changed || (ready && confirmNationality)
  return {fill, field, feedback, scanRevision, busy, pending, ready, loading: !editor && !problem, changed, canSave, pick:chooseContact, validate, syncCard,
    hasContact: !!(link || values.emergencyName || values.emergencyMobile || values.emergencyRelationship),
    save: () => { if (canSave) void submit() },
    clearVersion: ready && editor && Object.keys(editor.original).length ? editor.etag ?? undefined : undefined,
    clearFields: () => { if (ready) void submit(true) },
    clear: section === 'emergency' && ready && editor && Object.keys(editor.original).length > 0 &&
      <AlertDialog title={title} description={t.confirmSection}
        trigger={<Button variant="ghost" aria-label={m.remove + " " + title} isDisabled={!canSubmit}>{m.remove}</Button>}
        closeLabel={messages.security.cancel} cancelLabel={messages.security.cancel}
        confirmLabel={m.remove} onConfirm={() => submit(true)} />,
  }
}
