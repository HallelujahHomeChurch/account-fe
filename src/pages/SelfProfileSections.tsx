import { PassportNameField } from '../components/PassportNameField'
import { invalidPassportNamePatch, passportNameDraftKeys, passportNameKeys, passportNamePatch } from '../lib/passport-name'
import { validMemberName, validBirthday } from '../lib/member-quality'
import type { PassportReading } from '../lib/passport-scan'
import './profile-sections.css'
import { AlertDialog, Button, Card, DatePicker, Dialog, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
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
  sectionFields, selfEmergencyFields, legacySelfTravelFields, selfTravelFields, type MemberTransportFetch, type ProfileSubject,
} from '../lib/member-details'
import { isPossibleMobile, normalizeMobile, splitMobile } from '../lib/mobile-number'
import { PassportPhotoPanel, type PhotoClearControls, type PhotoClearHandle, type PhotoClearState } from './PassportPhotoPanel'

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
type GenderFill = { onSaving?: (value: boolean) => void; basicBusy?: boolean; basicDirty?: boolean; fillGender?: (gender: NonNullable<PassportReading["gender"]>) => void }
type Props = Context & GenderFill & { renderBasic: (slots?: PersonalSlots) => ReactNode; photoEnabled: boolean; familyEnabled: boolean }
type MemberTab = 'personal' | 'family' | 'passport'

function tabFromHash(hash: string, hasFamily: boolean): MemberTab {
  if (hash === '#family' && hasFamily) return 'family'
  if (hash === '#passport') return 'passport'
  return 'personal'
}

export function SelfProfileSections({ owner, send, session, paused, photoEnabled, familyEnabled, renderBasic, onDirty, onSaving, fillGender, basicBusy, basicDirty = false, onResult }: Props) {
  const { locale } = useLocale()
  const location = useLocation()
  const t = selfProfileMessages[locale]
  const m = memberDetailsMessages[locale]
  const [person, setPerson] = useState<ProfileSubject>()
  const [passportNameEnabled, setPassportNameEnabled] = useState(false)
  const [failed, setFailed] = useState(false)
  const [expired, setExpired] = useState(false)
  const [dirtyTabs, setDirtyTabs] = useState<{ personal: boolean; passport: boolean }>({ personal: false, passport: false })
  const dirty = useRef(new Set<Section>())
  const hiddenSince = useRef<number | undefined>(undefined)
  const report = useCallback((section: Section, value: boolean) => {
    if (value) dirty.current.add(section)
    else dirty.current.delete(section)
    setDirtyTabs({
      personal: dirty.current.has('additional') || dirty.current.has('emergency'),
      passport: dirty.current.has('travel') || dirty.current.has('photo'),
    })
    onDirty(dirty.current.size > 0)
  }, [onDirty])
  const lock = useCallback(() => {
    setPerson(undefined)
    setFailed(true)
    dirty.current.clear()
    setDirtyTabs({ personal: false, passport: false })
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
      setPassportNameEnabled(directory.supportsPassportName)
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
  const [selectedTab, setSelectedTab] = useState<MemberTab>(() => tabFromHash(location.hash, !!client))
  const activeTab: MemberTab = selectedTab === 'family' && !client ? 'personal' : selectedTab

  useEffect(() => {
    if (location.hash === '#family' || location.hash === '#passport' || location.hash === '#personal') {
      setSelectedTab(tabFromHash(location.hash, !!client))
    }
  }, [location.hash, location.key, client])

  useEffect(() => {
    const onOpenFamily = () => {
      if (client) setSelectedTab('family')
    }
    document.addEventListener('hhc:open-family', onOpenFamily)
    return () => document.removeEventListener('hhc:open-family', onOpenFamily)
  }, [client])

  function selectTab(tab: MemberTab, event: MouseEvent<HTMLAnchorElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return
    event.preventDefault()
    setSelectedTab(tab)
    const target = document.getElementById(tab)
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'start' })
  }

  const familyCard = client && !paused && <FamilyLinks hidden={activeTab !== 'family'} client={client} contacts={contacts} onPendingChange={setPending} onMutation={refreshFamily} />
  const cards = memberCardMessages[locale]
  const retry = () => { setExpired(false); setFailed(false) }
  const personalUnsaved = basicDirty || dirtyTabs.personal
  const passportUnsaved = dirtyTabs.passport
  return <>
    {paused && <Skeleton className="account-page-skeleton" label={m.loading} />}
    <div hidden={paused}>
      <div className="profile-section-fields grid gap-5">
        <div className="member-overview">
          <p className="member-overview-copy">{cards.intro}</p>
          <div className="member-jumps">
            {(person || failed) && <a onClick={event => selectTab('personal', event)} href="#personal"
              data-active={activeTab === 'personal' ? 'true' : undefined}
              aria-current={activeTab === 'personal' ? 'location' : undefined}>
              <UserRound size={16} aria-hidden />{cards.title}
              {personalUnsaved && <span className="member-tab-dot" aria-hidden="true" />}
            </a>}
            {client && (person || failed) && <a onClick={event => selectTab('family', event)} href="#family"
              data-active={activeTab === 'family' ? 'true' : undefined}
              aria-current={activeTab === 'family' ? 'location' : undefined}>
              <UsersRound size={16} aria-hidden />{familyMessages[locale].members}
              {pending > 0 && <span className="status-pill">{pending}</span>}
            </a>}
            {(person || failed) && <a onClick={event => selectTab('passport', event)} href="#passport"
              data-active={activeTab === 'passport' ? 'true' : undefined}
              aria-current={activeTab === 'passport' ? 'location' : undefined}>
              <BookUser size={16} aria-hidden />{cards.documents}
              {passportUnsaved && <span className="member-tab-dot" aria-hidden="true" />}
            </a>}
          </div>
        </div>
        {failed && <div role="alert" className="member-callout member-callout--danger justify-items-start">
          <p className="m-0">{expired ? t.expired : t.failed}</p>
          <Button onPress={retry}>{m.retry}</Button>
        </div>}
        {/* Remount on loss of authority so no protected values survive in the fallback. */}
        {person || failed ? <MemberCards key={person?.subjectId ?? 'unavailable'}
          activeTab={activeTab}
          owner={owner} send={send} session={session} person={person} paused={paused} passportNameEnabled={passportNameEnabled}
          lock={lock} report={report} onSaving={onSaving} basicBusy={basicBusy} onResult={onResult} fillGender={fillGender} renderBasic={renderBasic} familyCard={familyCard} familyRevision={familyRevision}
          contacts={contacts} photoEnabled={photoEnabled} retry={retry} /> : <Skeleton label={m.loading} />}
      </div>
    </div>
  </>
}

type Editor = { client: MemberSectionClient; original: Record<string, string>; etag: string | null }
type EditorProps = Omit<Context, 'onDirty'> & {
  person: ProfileSubject | undefined
  passportNameEnabled: boolean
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
  passportName: 257, passportFamilyName: 128, passportGivenName: 128, passportAlias: 128, nationality: 96, passportNumber: 64,
  passportExpiry: 10, issuingCountry: 96, birthDate: 10, address: 256,
  emergencyName: 128, emergencyMobile: 16, emergencyRelationship: 64, emergencyLinkId: 36,
}
function invalidValue(key: string, value: string) {
  if (!value) return false
  if (key === 'emergencyMobile') return !isPossibleMobile(value)
  if (key === 'birthDate') return !validBirthday(value)
  if (key === 'emergencyName') return !validMemberName(value)
  if (key === 'passportExpiry') {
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

function MemberCards({activeTab, onSaving, basicBusy, fillGender, renderBasic, familyCard, familyRevision, photoEnabled, contacts, retry, ...context}: EditorProps & GenderFill & {
  activeTab: MemberTab; renderBasic: Props['renderBasic']; familyCard: ReactNode; familyRevision: number; photoEnabled: boolean; retry: () => void; contacts?: FamilyContacts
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
    <Card hidden={activeTab !== 'personal'} id="personal" tabIndex={-1} className="panel-card settings-card member-tab-panel">
      <Card.Header><Card.Title className="member-card-title"><UserRound size={20} aria-hidden />{cards.title}</Card.Title></Card.Header>
      <Card.Content>
        {!context.paused && renderBasic({
          birth: extra.field('birthDate'), address: extra.field('address'), feedback: extra.feedback,
          emergency: <section aria-label={labels.emergency} className="member-split-row">
            <div className="member-split-aside">
              <h3>{labels.emergency}</h3>
              <div className="member-split-aside-actions">
                {family && contacts && emergency.ready && <FamilyContactPicker client={family} contacts={contacts}
                  disabled={busy} hasValues={emergency.hasContact} onPick={emergency.pick} />}
                {emergency.clear}
              </div>
            </div>
            <div className="member-split-body">
              {emergency.syncCard ?? <div className="member-contact-grid">
                {emergency.field('emergencyName')}{emergency.field('emergencyRelationship')}{emergency.field('emergencyMobile')}
              </div>}
              {emergency.feedback}
            </div>
          </section>,
          busy, dirty: extra.changed || emergency.changed,
          validate: () => extra.validate() && emergency.validate(),
          save: () => {extra.save(); emergency.save()},
        })}
      </Card.Content>
    </Card>
    {familyCard}
    <Card hidden={activeTab !== 'passport'} id="passport" tabIndex={-1} className="panel-card settings-card member-tab-panel">
      <Card.Header><Card.Title className="member-card-title"><BookUser size={20} aria-hidden />{cards.documents}</Card.Title></Card.Header>
      <Card.Content className="grid min-w-0">
        {photoEnabled && context.person && <section className="member-split-row">
          <div className="member-split-aside">
            <h3>{self.photo}</h3>
          </div>
          <div className="member-split-body">
            <SelfPhoto {...context} apply={apply} clearControls={{onPhotoState:setPhotoState, handle:photoHandle}}
              scanRevision={travel.scanRevision} scanDisabled={!!confirmation || !travel.ready || travel.busy || extra.loading || busy || !!basicBusy} />
          </div>
        </section>}
        <section className="member-split-row" aria-label={self.travel}>
          <div className="member-split-aside">
            <h3>{self.travel}</h3>
            <p>{cards.help}</p>
          </div>
          <div className="member-split-body">
            <div className="member-text-fields grid min-w-0 gap-4">
              {['passportName','passportAlias','passportNumber','passportExpiry','nationality','issuingCountry'].map(key =>
                <div key={key} className={key === 'passportName' ? 'min-w-0 member-wide' : 'min-w-0'}>{travel.field(key)}</div>)}
            </div>
            {travel.feedback}
          </div>
        </section>
        <div className="member-card-footer">
          <div className="flex flex-wrap items-center gap-2">
            {!context.person && <Button variant="secondary" onPress={retry}>{memberDetailsMessages[locale].retry}</Button>}
            {(photo || fields) && <Button id="passport-clear" variant="ghost" isDisabled={blocked}
              aria-label={clearCopy.title} onPress={() => setConfirmation({
                fields, photo, target: fields && photo ? undefined : photo ? 'photo' : 'fields',
              })}>{memberDetailsMessages[locale].remove}…</Button>}
          </div>
          <div className="member-details-actions">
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
            {travel.ready && <Button aria-busy={travel.busy} isDisabled={travel.busy || !travel.changed} onPress={() => {if (travel.validate()) travel.save()}}>{cards.savePassport}</Button>}
          </div>
        </div>
      </Card.Content>
    </Card>
  </>
}

function useSectionEditor({passportNameEnabled, person, lock, owner, send, session, paused, report, onResult}: EditorProps,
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
  const [preservedDraft, setDraft] = useState<Record<string,string>>()
  // Offer the preserved changes only after a conflicting read, never during verification.
  const draft = expectedVersion ? undefined : preservedDraft
  const [values, setValues] = useState<Record<string, string>>({})
  const [phone, setPhone] = useState(splitMobile(null))
  const [writing, setWriting] = useState<'patch' | 'reconcile'>()
  const [problem, setProblem] = useState<'failed' | 'uncertain' | 'reread' | 'changed' | 'interrupted' | 'contactFailed' | 'verify'>()
  const [saved, setSaved] = useState(false)
  const [invalid, setInvalid] = useState<string>()
  const request = useRef<AbortController | null>(null)
  const fields = section === 'travel' ? (passportNameEnabled ? selfTravelFields : legacySelfTravelFields)
    : section === 'emergency' ? selfEmergencyFields : sectionFields[section]
  const changes = Object.fromEntries(fields.filter(k => !passportNameKeys.includes(k) &&
      values[k] !== undefined && values[k].trim() !== (editor?.original[k] ?? ''))
    .map(k => [k, values[k].trim() || null]))
  if (section === 'travel' && passportNameEnabled) Object.assign(changes, passportNamePatch(values, editor?.original))
  const invalidName = invalidPassportNamePatch(changes)
  const dirty = !!draft || invalidName || !!Object.keys(changes).length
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
    const next = keep ? { ...editor.original, ...draft } : editor.original
    if (keep && section === 'emergency') {
      if (draft.emergencyLinkId) {
        for (const key of sectionFields.emergency) next[key] = ''
      } else next.emergencyLinkId = ''
    }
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
    const field = target === 'passportName' ? 'passportFamilyName' : target
    document.querySelector<HTMLInputElement>(`input[name="${field}"]`)?.focus()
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
    const keys = Object.keys(changes).filter(key => !passportNameKeys.includes(key))
    if (Object.hasOwn(changes, 'passportName')) keys.push(...passportNameDraftKeys)
    const edits = Object.fromEntries(keys.map(key => [key, values[key] ?? '']))
    setDraft(edits)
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
      const receipt = pending
        ? await editor.client.reconcile(signal, null)
        : await editor.client.patch(clear ? Object.fromEntries(fields.map(k => [k, null])) : changes, editor.etag, signal, null)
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
  function fieldLabel(key: string) {
    if (key === 'emergencyLinkId') return s.emergency
    if (key === 'passportAlias' || key === 'passportFamilyName' || key === 'passportGivenName') return c[key]
    return s[key as keyof typeof s]
  }
  // A manual draft may now replace a family source added on another device.
  // Name that change before offering the choice and again before the write.
  const savedFamilyContact = section === 'emergency' && !!editor?.original.emergencyLinkId
  const manualConflict = savedFamilyContact && !!draft && !draft.emergencyLinkId
  const feedback = !person ? <p className="text-sm">{title} · {t.failed}</p> : !editor ? problem ? <div role="alert" className="member-callout member-callout--danger"><p className="m-0">{title} · {notices[problem]}</p>
    <div><Button onPress={() => setProblem(undefined)}>{m.retry}</Button></div></div> : <Skeleton label={m.loading} />
    : draft ? <div className="member-conflict-box">
      <p role="alert" className="m-0 font-semibold">{manualConflict ? t.familySourceConflict : m.conflict}</p>
      <ul>{Object.keys(draft).filter(key => key !== 'passportNameBlank').map(key => <li key={key}>{fieldLabel(key)}</li>)}</ul>
      <div className="member-conflict-actions">
        <Button onPress={() => restore(true)}>{manualConflict ? t.keepManual : m.keep}</Button>
        <Button variant="secondary" onPress={() => restore(false)}>{m.latest}</Button>
      </div>
    </div> : <>
      {savedFamilyContact && changes.emergencyLinkId === null && <p role="status" className="member-callout member-callout--warning m-0">{t.stopContactSync}</p>}
      {section === 'travel' && <p className="m-0 text-sm text-[var(--color-muted)]">{t.passportCountries}</p>}
      {problem && <p className="member-callout member-callout--danger m-0" role="alert">{notices[problem]}</p>}
      {invalid && invalid !== 'emergencyMobile' && invalid !== 'passportName' && <p role="alert" className="form-error m-0">{fieldLabel(invalid)} · {t.invalid}</p>}
      {saved && <p role="status" className="member-callout member-callout--success m-0">{title} · {s.saved}</p>}
      {pending && <div><Button isDisabled={!canSubmit} onPress={() => void submit()}>{s.reconcile}</Button></div>}
    </>

  function field(key: string) {
    if (!ready || paused) return null
    if (key === 'passportName') return <PassportNameField values={values} enabled={passportNameEnabled}
      invalid={invalid === key} busy={busy} change={next => {
        for (const [name, value] of Object.entries(next)) edit(name, value)
      }} />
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
        value={values[key] ?? ''} onChange={value => edit(key,value)}/>
    }
    const labels:Record<string,string> = {address:c.address, emergencyName:c.contactName, passportAlias:c.passportAlias, emergencyRelationship:c.emergencyRelationship}
    return <TextField name={key} autoComplete="off" value={values[key] ?? ''}
      isInvalid={invalid === key} isDisabled={busy} onChange={value => edit(key, value)}>
      <Label>{labels[key] ?? s[key as keyof typeof s]}</Label><Input />
    </TextField>
  }
  const syncCard = link ? <div className="member-sync-card">
    {preview === undefined ? <Skeleton label={m.loading}/> : preview ? <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <strong><bdi>{preview.name}</bdi></strong>
          {preview.relationship && <bdi className="text-sm text-[var(--color-muted)]">{preview.relationship}</bdi>}
        </div>
        <span className="status-pill" data-verified="true">{changed ? sync.willSync : sync.synced}</span>
      </div>
      <bdi dir="ltr" className="font-mono text-sm">{preview.mobile}</bdi>
    </> : <p role="alert" className="form-error m-0">{sync.syncUnavailable}</p>}
    <div className="flex flex-wrap gap-2 pt-1">
      <Button variant="secondary" isDisabled={busy} onPress={() => chooseContact('')}>{sync.manual}</Button>
      <Button variant="ghost" isDisabled={busy} onPress={refreshLink}>{sync.refreshContact}</Button>
    </div>
  </div> : null
  function fill(reading:PassportReading) {
    if (!ready || paused || busy) return
    const untouched = (key:string) => !values[key] && !touched.current.has(key)
    if (section === 'additional' && untouched('birthDate') && reading.birth) update('birthDate',reading.birth)
    if (section !== 'travel') return
    if (passportNameEnabled && reading.family && reading.given && passportNameKeys.every(untouched)) {
      update('passportFamilyName',reading.family)
      update('passportGivenName',reading.given)
    }
    if (untouched('passportNumber')) update('passportNumber',reading.number)
    if (untouched('passportExpiry')) update('passportExpiry',reading.expiry)
    if (untouched('issuingCountry') && reading.issuer) update('issuingCountry',reading.issuer)
    if (untouched('nationality') && reading.nationality) update('nationality',reading.nationality)
  }
  return {fill, field, feedback, scanRevision, busy, pending, ready, loading: !editor && !problem, changed, pick:chooseContact, validate, syncCard,
    hasContact: !!(link || values.emergencyName || values.emergencyMobile || values.emergencyRelationship),
    save: () => { if (changed) void submit() },
    clearVersion: ready && editor && Object.keys(editor.original).length ? editor.etag ?? undefined : undefined,
    clearFields: () => { if (ready) void submit(true) },
    clear: section === 'emergency' && ready && editor && Object.keys(editor.original).length > 0 &&
      <AlertDialog title={title} description={t.confirmSection}
        trigger={<Button variant="ghost" aria-label={m.remove + " " + title} isDisabled={!canSubmit}>{m.remove}</Button>}
        closeLabel={messages.security.cancel} cancelLabel={messages.security.cancel}
        confirmLabel={m.remove} onConfirm={() => submit(true)} />,
  }
}
