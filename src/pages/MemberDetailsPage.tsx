import { validMemberName, validTaiwanID } from '../lib/member-quality'
import { SingleNameChoice } from '../components/SingleNameChoice'
import { MemberSaveResults } from './MemberSaveResults'
import { memberSaveMessages } from '../i18n/member-save'
import { useMemberSaveFeedback } from './useMemberSaveFeedback'
import { SelfProfileSections, type PersonalSlots } from './SelfProfileSections'
import { selfProfileMessages } from '../i18n/self-profile'
import { memberCardMessages } from '../i18n/member-cards'
import { MemberGenderSelect } from '../components/MemberGenderSelect'
import { DirtyNavigationGuard } from '../components/DirtyNavigationGuard'
import { MemberDraft, type Draft } from '../auth/member-draft'
import { AlertDialog, Button, Card, Form, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useContext, useEffect, useEffectEvent, useLayoutEffect, type RefObject, type ReactNode, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, UNSAFE_DataRouterContext } from 'react-router-dom'
import { MobileNumberField } from '../components/MobileNumberField'
import { isPossibleMobile, normalizeMobile, splitMobile } from '../lib/mobile-number'
import { useReleaseHold } from '../lib/use-release-hold'
import { useAuth } from '../auth/auth-context'
import { useLocale } from '../i18n/locale-context'
import { memberDetailsMessages } from '../i18n/member-details'
import {
  isMemberCsrfFailure,
  isMemberDetails,
  MemberDetailsClient,
  MemberDetailsError,
  type MemberDetails,
} from '../lib/member-details'

const empty: MemberDetails = { familyName: null, givenName: null, gender: null, identityDocument: null, mobile: null }

type Latest = { details: MemberDetails | null; etag: string | null }
type Field = keyof MemberDetails
const detailFields: Field[] = ['singleName','familyName','givenName','gender','identityDocument','mobile']
function normalizeID(value: string | null) {
  return (
    value
      ?.trim()
      .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .replace(/[a-z]/g, (c) => c.toUpperCase()) || null
  )
}

function normalized(editor: Draft) {
  const { fields, phone, original } = editor
  // Some accepted legacy values lose a trunk prefix when parsed a second time.
  const stored = splitMobile(original.mobile)
  const unchanged = phone.raw === stored.raw && phone.region === stored.region
  return {
    ...fields,
    ...(fields.singleName != null ? { singleName: fields.singleName.trim() } : {}),
    familyName: fields.familyName?.trim() || null,
    givenName: fields.givenName?.trim() || null,
    identityDocument: normalizeID(fields.identityDocument),
    mobile: unchanged ? original.mobile : normalizeMobile(phone.raw, phone.region),
  }
}

export function MemberDetailsPage({ accessRetry, visibleSession, draft, familyEnabled = false, selfEnabled = false, photoEnabled = false, suspended = false }: {
  accessRetry?: ReactNode
  visibleSession?: RefObject<((signal: AbortSignal) => Promise<boolean>) | null>
  draft?: MemberDraft
  familyEnabled?: boolean
  selfEnabled?: boolean
  photoEnabled?: boolean
  suspended?: boolean
}) {
  const [local] = useState(() => new MemberDraft())
  const store = draft ?? local
  const auth = useAuth()
  const { locale, messages: {security: authLabels} } = useLocale()
  const t = memberDetailsMessages[locale]
  const cards = memberCardMessages[locale]
  const labels = selfProfileMessages[locale]
  const dataRouter = useContext(UNSAFE_DataRouterContext)
  const owner = auth.profile?.id
  const supported = Boolean(
    globalThis.crypto?.subtle &&
    typeof crypto.randomUUID === 'function' &&
    typeof globalThis.AbortSignal?.prototype.throwIfAborted === 'function' &&
    typeof Intl.DisplayNames === 'function',
  )
  const send = useMemo(() => auth.api.memberTransportFetch?.bind(auth.api), [auth.api])
  const client = useMemo(
    () =>
      supported && owner && auth.api.memberTransportFetch
        ? new MemberDetailsClient(auth.api.memberTransportFetch.bind(auth.api), owner)
        : null,
    [owner, auth.api, supported],
  )
  const [expired, setExpired] = useState(false)
  const [editor, setEditor] = useState<Draft>()
  const [singleEnabled, setSingleEnabled] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [sectionDirty, setSectionDirty] = useState(false)
  const [sectionSaving, setSectionSaving] = useState(false)
  const unsaved = dirty || sectionDirty
  const [state, setState] = useState<'loading' | 'ready' | 'busy' | 'recover' | 'compare' | 'failed' | 'denied'>(
    'loading',
  )
  const [error, setError] = useState<keyof typeof t | ''>('')
  const [invalid, setInvalid] = useState<Field>()
  const [notice, setNotice] = useState<keyof typeof t | ''>('')
  const [latest, setLatest] = useState<Latest>()
  const [revision, setRevision] = useState(0)
  const page = useRef<HTMLElement>(null)
  // Safari may leave less than a single input row between the tab strip
  // and the keyboard after rotating. Only intervene on a width change.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    let width = viewport.width
    let anchor: HTMLElement | undefined
    let timer: number | undefined
    const reset = () => {
      anchor = undefined
      window.clearTimeout(timer)
    }
    const resize = () => {
      const changed = width !== viewport.width
      width = viewport.width
      if (!changed || viewport.scale !== 1) return
      const field = anchor ?? document.activeElement
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
          || !page.current?.contains(field) || !field.matches('input:not([type]), input:is([type=text],[type=search],[type=tel],[type=email],[type=url],[type=number]), textarea')) return
      const reveal = () => {
        if (field.isConnected && !document.hidden && viewport.scale === 1 &&
            (document.activeElement === field || (anchor === field && document.activeElement === document.body))) {
          field.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
        }
      }
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (document.hidden || viewport.scale !== 1) return
        if (viewport.height < 120 && document.activeElement === field) {
          field.blur()
          anchor = field
          // Wait for Safari to finish restoring the layout viewport.
          timer = window.setTimeout(reveal, 350)
        } else if (anchor || window.innerHeight - viewport.height > 120) reveal()
      }, 300)
    }
    viewport.addEventListener('resize', resize)
    document.addEventListener('pointerdown', reset, true)
    document.addEventListener('focusin', reset)
    return () => {
      viewport.removeEventListener('resize', resize)
      document.removeEventListener('pointerdown', reset, true)
      document.removeEventListener('focusin', reset)
      reset()
    }
  }, [])

  // useMemberAccess compares the verifier by identity after a focus check.
  // Starting or finishing a write must not invalidate a check already in flight.
  const canVerifySession = state === 'ready' || state === 'busy'
  useLayoutEffect(() => {
    if (!visibleSession || !selfEnabled || suspended || !client || !editor?.session || !canVerifySession) return
    visibleSession.current = signal => client.binding === editor.session ? client.sameSession(signal) : Promise.resolve(false)
    return () => { visibleSession.current = null }
  }, [visibleSession, selfEnabled, suspended, client, editor?.session, canVerifySession])

  // A transient access failure must mask the editor without throwing away
  // a same-session draft. Never extend its deadline on a failed retry.
  const pausedAt = useRef<number | undefined>(undefined)
  const paused = suspended || state === 'failed' || state === 'loading'
  const saving = state === 'busy' || sectionSaving
  const { results, setResults, beginPersonal, onResult, showBreakdown } = useMemberSaveFeedback(paused || state === 'denied')
  const expireDraft = useEffectEvent(() => {
    if (unsaved) setExpired(true)
    store.clear()
    setEditor(undefined)
    setLatest(undefined)
    setDirty(false)
    setResults({})
    setNotice('')
  })
  const reconcileInterruptedWrite = useEffectEvent(() => {
    // No dispatch marker means that the interrupted write never left the browser.
    if (results.basic === 'saving') {
      onResult('basic', 'failed')
      setError('notSent')
    }
  })
  const loadedSession = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (paused) {
      pausedAt.current ??= Date.now()
      store.suspend()
    }
    const remaining = 90_000 - (Date.now() - (pausedAt.current ?? Date.now()))
    if (paused && remaining <= 0) expireDraft()
    if (!paused) pausedAt.current = undefined
    const timer = paused && remaining > 0 ? setTimeout(expireDraft, remaining) : undefined
    const hide = () => expireDraft()
    window.addEventListener('pagehide', hide)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', hide)
    }
  }, [paused, store, suspended])

  // Keep the scroll range while private fields are masked on a true background transition.
  const scroll = useRef<{ documentTop: number; panelTop: number } | null>(null)
  const masked = suspended || state === 'loading'
  useLayoutEffect(() => {
    const node = page.current
    if (!selfEnabled || !node || masked) return
    node.style.removeProperty('min-height')
    const panel = node.closest('.account-content')
    const root = document.scrollingElement
    // WebKit can reset either scroll container while the form is masked.
    if (scroll.current) {
      if (root) root.scrollTop = scroll.current.documentTop
      if (panel) panel.scrollTop = scroll.current.panelTop
      scroll.current = null
    }
    const reserve = () => {
      scroll.current ??= { documentTop: root?.scrollTop ?? 0, panelTop: panel?.scrollTop ?? 0 }
      node.style.minHeight = node.offsetHeight + 'px'
      const family = node.querySelector<HTMLElement>('#family')
      if (family) node.style.setProperty('--member-family-height', family.offsetHeight + 'px')
    }
    // Reserve before React removes fields, otherwise browsers clamp the scroll offset.
    document.addEventListener('visibilitychange', reserve, true)
    window.addEventListener('pagehide', reserve, true)
    return () => {
      document.removeEventListener('visibilitychange', reserve, true)
      window.removeEventListener('pagehide', reserve, true)
    }
  }, [masked, selfEnabled])
  useReleaseHold(unsaved || saving || Boolean(editor?.pending))
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    if (!unsaved && !saving) return
    const leave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [unsaved, saving])

  useEffect(() => {
    if (suspended) {
      setState('loading')
      return
    }
    const controller = new AbortController()
    request.current = controller
    if (!selfEnabled) setEditor(undefined)
    setState('loading')
    setError('')
    setLatest(undefined)
    setInvalid(undefined)
    if (!client || !owner) {
      setState('failed')
      setError('failed')
      return
    }
    client
      .load(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        // A read started before expiry can finish after it on a throttled tab.
        if (pausedAt.current !== undefined && Date.now() - pausedAt.current >= 90_000) expireDraft()
        pausedAt.current = undefined
        const sameSession = loadedSession.current !== null && loadedSession.current === client.binding
        if (!sameSession) setResults({})
        loadedSession.current = client.binding ?? null
        setNotice('')
        setSingleEnabled(!!result.singleNameEnabled)
        const previous = store.restore(owner, client.binding)
        const current = {
          owner,
          session: client.binding ?? '',
          etag: result.etag,
          original: result.details ?? empty,
          fields: result.details ?? empty,
          phone: splitMobile(result.details?.mobile ?? null),
        }
        setDirty(false)
        if (previous) {
          const pending = previous.pending
          const saved =
            pending &&
            (pending.value === null
              ? result.details === null
              : result.details !== null &&
                detailFields.every((key) => (pending.value?.[key] ?? null) === (result.details?.[key] ?? null)))
          if (saved) {
            onResult('basic','saved')
            setNotice(pending.value === null ? 'cleared' : 'same')
          } else {
            setEditor(previous)
            setDirty(true)
            if (pending?.uncertain && previous.etag === result.etag) {
              setState('recover')
              onResult('basic','uncertain')
              setError('pending')
              return
            }
            if (pending || previous.etag !== result.etag) {
              setLatest(result)
              setState('compare')
              onResult('basic','conflict')
              setError('conflict')
              return
            }
            reconcileInterruptedWrite()
            setState('ready')
            return
          }
        }
        if (!previous && sameSession) reconcileInterruptedWrite()
        store.clear()
        setEditor(current)
        setState('ready')
      })
      .catch((caught) => {
        if (controller.signal.aborted) return
        if (caught instanceof MemberDetailsError && [401, 403].includes(caught.status)) {
          store.clear()
          setDirty(false)
          setState('denied')
          return
        }
        if (!selfEnabled) setEditor(undefined)
        setState('failed')
        setError('failed')
      })
    return () => {
      controller.abort()
      request.current?.abort()
      request.current = null
    }
  }, [client, owner, store, revision, suspended, selfEnabled, onResult, setResults])

  function edit(next: Draft) {
    setExpired(false)
    onResult('basic','unchanged')
    setInvalid(undefined)
    setError('')
    setNotice('')
    setDirty(true)
    setEditor(next)
    store.save(next)
  }
  function choose(keep: boolean) {
    if (!latest || !editor) return
    const fields = latest.details ?? empty
    const next = { ...editor, pending: undefined, original: fields, etag: latest.etag }
    if (keep) {
      // Only reapply the fields this editor changed. An unrelated update from
      // another device must survive the next version-conditional replacement.
      const local = normalized(editor)
      const merged = { ...fields }
      // Crossing name modes is atomic. A phone-only edit must retain the latest name.
      const switched = (local.singleName != null) !== (editor.original.singleName != null)
      if (switched || (local.singleName != null && local.singleName !== editor.original.singleName)) {
        Object.assign(merged, {singleName:local.singleName ?? null, familyName:local.familyName, givenName:local.givenName})
      } else if (fields.singleName != null && (local.familyName !== editor.original.familyName || local.givenName !== editor.original.givenName)) {
        Object.assign(merged, {singleName:null, familyName:local.familyName, givenName:local.givenName})
      }
      for (const key of Object.keys(empty) as Field[]) {
        if (local[key] !== editor.original[key]) Object.assign(merged, { [key]: editor.fields[key] })
      }
      edit({
        ...next,
        fields: merged,
        phone: local.mobile === editor.original.mobile ? splitMobile(fields.mobile) : editor.phone,
      })
    } else {
      store.clear()
      setEditor({ ...next, fields, phone: splitMobile(fields.mobile) })
      setDirty(false)
      setError('')
    }
    onResult('basic','unchanged')
    setLatest(undefined)
    setState('ready')
  }
  async function write(input: MemberDetails | null) {
    if (!client || !editor || state !== 'ready' || (!input && !editor.etag)) return
    const controller = new AbortController()
    request.current = controller
    onResult('basic', 'saving', !!input)
    setState('busy')
    setNotice('')
    setError('')
    setInvalid(undefined)
    const markPending = (uncertain: boolean) => store.save({ ...editor, pending: { value: input, uncertain } })
    client.onDispatch = () => markPending(true)
    try {
      const etag = input
        ? await client.save(input, editor.etag, controller.signal)
        : await client.remove(editor.etag!, controller.signal).then(() => null)
      if (controller.signal.aborted) return
      store.clear()
      setDirty(false)
      setState('ready')
      onResult('basic', 'saved', !!input)
      if (!input) setNotice('deleted')
      setEditor({
        ...editor,
        etag,
        original: input ?? empty,
        fields: input ?? empty,
        phone: splitMobile(input?.mobile ?? null),
      })
    } catch (caught) {
      if (controller.signal.aborted) return
      if (caught instanceof MemberDetailsError) {
        if (caught.status === 401 || (caught.status === 403 && !isMemberCsrfFailure(caught.code))) {
          store.clear()
          setEditor(undefined)
          setDirty(false)
          setState('denied')
          return
        }
        if (caught.uncertain || [409, 412].includes(caught.status)) {
          markPending(caught.uncertain || caught.status === 409)
          setState('recover')
          onResult('basic', caught.uncertain ? 'uncertain' : 'conflict', !!input)
          setError(caught.uncertain ? 'uncertain' : 'conflict')
          return
        }
      }
      if (dirty) store.save(editor)
      else store.clear()
      setState('ready')
      onResult('basic', 'failed', !!input)
      setError('notSent')
    } finally {
      client.onDispatch = undefined
    }
  }
  function submit(event: FormEvent<HTMLFormElement>, slots?: PersonalSlots) {
    event.preventDefault()
    if (!editor || state !== 'ready' || slots?.busy || (slots && !dirty && !slots.dirty)) return
    const input = normalized(editor)
    if (!singleEnabled && (input.singleName ?? null) !== (editor.original.singleName ?? null)) {
      setError('conflict')
      return
    }
    if (editor.original.singleName && input.singleName == null && (!input.familyName || !input.givenName)) {
      const missing = input.familyName ? 'givenName' : 'familyName'
      setInvalid(missing)
      setError('invalid')
      event.currentTarget.querySelector<HTMLInputElement>('input[name="' + missing + '"]')?.focus()
      return
    }
    if (input.mobile !== editor.original.mobile && !isPossibleMobile(input.mobile)) {
      setInvalid('mobile')
      setError('invalid')
      event.currentTarget.querySelector<HTMLInputElement>('input[name="mobile"]')?.focus()
      return
    }
    const issue = detailFields.find(key => {
      const value = input[key]
      if (!value || value === editor.original[key]) return false
      if (key === 'identityDocument') return !validTaiwanID(value)
      return ['familyName','givenName','singleName'].includes(key) && !validMemberName(value)
    })
    if (issue) {
      setInvalid(issue)
      setError('invalid')
      event.currentTarget.querySelector<HTMLInputElement>('input[name="' + issue + '"]')?.focus()
      return
    }
    if (slots && !slots.validate()) return
    if ((!slots || dirty) && !isMemberDetails(input)) {
      const first = detailFields.find((key) => key in input && !isMemberDetails({ ...empty, [key]: input[key] }))
      setInvalid(first)
      setError('invalid')
      if (first) (event.currentTarget.elements.namedItem(first) as HTMLElement | null)?.focus()
      return
    }
    setExpired(false)
    beginPersonal()
    if (!slots || dirty) void write(input)
    slots?.save()
  }
  if (state === 'denied') return <Navigate replace to="/profile" />
  if (!supported) return <p role="alert">{t.unsupported}</p>
  function basic(slots?: PersonalSlots) {
    const disabled = state !== 'ready' || !!slots?.busy
    return <>
      {notice ? (
        <p className="form-notice" role="status">
          {selfEnabled && (notice === 'deleted' || notice === 'cleared') ? labels.basicCleared : slots ? labels.basic + ' · ' + t[notice] : t[notice]}
        </p>
      ) : null}
      {error && !invalid ? (
        <p className="form-error" role="alert">
          {t[error]}
        </p>
      ) : null}
      {state === 'recover' || state === 'failed' ? (
        <Button onPress={() => setRevision((n) => n + 1)}>{t.retry}</Button>
      ) : null}
      {latest && (
        <div className="member-conflict-box mb-4">
          <ul>
            {detailFields
              .filter((key) => editor && normalized(editor)[key] !== (latest.details ?? empty)[key])
              .map((key) => (
                <li key={key}>{t[key]}</li>
              ))}
          </ul>
          <div className="member-conflict-actions">
            <Button onPress={() => choose(true)}>{t.keep}</Button>
            <Button variant="secondary" onPress={() => choose(false)}>{t.latest}</Button>
          </div>
        </div>
      )}
      {state === 'loading' ? (
        <Skeleton className="account-page-skeleton" label={t.loading} />
      ) : editor ? (
        <Form onSubmit={event => submit(event, slots)} autoComplete="off">
          {slots ? <>
            <fieldset disabled={disabled} className="m-0 border-0 p-0">
              <legend className="sr-only">{t.title}</legend>
              <div className="member-split-row">
                <div className="member-split-aside">
                  <h3>{labels.basic}</h3>
                  {editor.etag && <div className="member-split-aside-actions">
                    <AlertDialog title={labels.clearBasic} description={labels.confirmBasic}
                      trigger={<Button variant="ghost" aria-label={labels.clearBasic} isDisabled={disabled}>{t.remove}</Button>}
                      closeLabel={authLabels.cancel} cancelLabel={authLabels.cancel} confirmLabel={t.remove}
                      onConfirm={() => write(null)} />
                  </div>}
                </div>
                <div className="member-split-body">
                  <div className="member-details-fields">
                    {!singleEnabled && (editor.fields.singleName ?? null) !== (editor.original.singleName ?? null) &&
                      <div className="member-wide member-callout member-callout--warning">
                        <p className="m-0">{t.namePaused}</p>
                        <div><Button type="button" variant="secondary" isDisabled={disabled} onPress={() => {
                          const fields = { ...editor.fields, familyName: editor.original.familyName, givenName: editor.original.givenName }
                          if (editor.original.singleName === undefined) delete fields.singleName
                          else fields.singleName = editor.original.singleName
                          edit({ ...editor, fields })
                        }}>{t.restoreName}</Button></div>
                      </div>}
                    {(singleEnabled || editor.fields.singleName != null) &&
                      <SingleNameChoice single={editor.fields.singleName != null} disabled={disabled || !singleEnabled}
                        change={single => edit({ ...editor, fields: { ...editor.fields,
                          singleName: single ? editor.original.singleName ?? '' : null,
                          familyName: single ? null : editor.original.familyName,
                          givenName: single ? null : editor.original.givenName,
                        } })} />}
                    {(['familyName', 'givenName', 'singleName', 'gender', 'identityDocument'] as const)
                      .filter(field => field === 'singleName' ? editor.fields.singleName != null :
                        field === 'familyName' || field === 'givenName' ? editor.fields.singleName == null : true)
                      .map((field) =>
                      field === 'gender' ? (
                        <div className="member-person-row" key={field}>
                        {slots.birth}
                        <MemberGenderSelect
                          value={editor.fields.gender}
                          isDisabled={disabled}
                          onChange={gender => edit({ ...editor, genderEdited: true, fields: { ...editor.fields, gender } })}
                        />
                        </div>
                      ) : (
                        <TextField
                          key={field}
                          className={field === 'identityDocument' ? 'member-identity' : undefined}
                          isDisabled={field === 'singleName' && !singleEnabled}
                          name={field}
                          type="text"
                          value={editor.fields[field] ?? ''}
                          isInvalid={invalid === field}
                          onChange={(value) => edit({ ...editor, fields: { ...editor.fields, [field]: field === 'singleName' ? value : value || null } })}
                          autoComplete="off"
                        >
                          <Label>{t[field]}</Label>
                          <Input aria-describedby={field === 'identityDocument'
                            ? invalid === field ? 'member-id-hint member-field-help' : 'member-id-hint'
                            : invalid === field ? 'member-field-help' : undefined} />
                          {field === 'identityDocument' && <span id="member-id-hint" className="text-sm text-[var(--color-muted)]">{t.idHint}</span>}
                          {invalid === field && (
                            <span id="member-field-help" className="form-error">
                              {field === 'identityDocument' ? t.idFormat : t.invalid}
                            </span>
                          )}
                        </TextField>
                      ),
                    )}
                    <div className="member-wide">{slots.feedback}</div>
                  </div>
                </div>
              </div>

              <div className="member-split-row">
                <div className="member-split-aside">
                  <h3>{cards.contact}</h3>
                </div>
                <div className="member-split-body">
                  <MobileNumberField
                    draft={editor.phone}
                    isDisabled={disabled}
                    invalid={invalid === 'mobile'}
                    onDirty={(phone) => edit({ ...editor, phone })}
                  />
                  <div className="member-wide">{slots.address}</div>
                </div>
              </div>
            </fieldset>
            {slots.emergency}
          </> : <fieldset disabled={disabled} className="member-details-fields">
            <legend className="sr-only">{t.title}</legend>
            {!singleEnabled && (editor.fields.singleName ?? null) !== (editor.original.singleName ?? null) &&
              <div className="member-wide member-callout member-callout--warning">
                <p className="m-0">{t.namePaused}</p>
                <div><Button type="button" variant="secondary" isDisabled={disabled} onPress={() => {
                  const fields = { ...editor.fields, familyName: editor.original.familyName, givenName: editor.original.givenName }
                  if (editor.original.singleName === undefined) delete fields.singleName
                  else fields.singleName = editor.original.singleName
                  edit({ ...editor, fields })
                }}>{t.restoreName}</Button></div>
              </div>}
            {(singleEnabled || editor.fields.singleName != null) &&
              <SingleNameChoice single={editor.fields.singleName != null} disabled={disabled || !singleEnabled}
                change={single => edit({ ...editor, fields: { ...editor.fields,
                  singleName: single ? editor.original.singleName ?? '' : null,
                  familyName: single ? null : editor.original.familyName,
                  givenName: single ? null : editor.original.givenName,
                } })} />}
            {(['familyName', 'givenName', 'singleName', 'gender', 'identityDocument'] as const)
              .filter(field => field === 'singleName' ? editor.fields.singleName != null :
                field === 'familyName' || field === 'givenName' ? editor.fields.singleName == null : true)
              .map((field) =>
              field === 'gender' ? (
                <div key={field}>
                <MemberGenderSelect
                  value={editor.fields.gender}
                  isDisabled={disabled}
                  onChange={gender => edit({ ...editor, genderEdited: true, fields: { ...editor.fields, gender } })}
                />
                </div>
              ) : (
                <TextField
                  key={field}
                  className={field === 'identityDocument' ? 'member-identity' : undefined}
                  isDisabled={field === 'singleName' && !singleEnabled}
                  name={field}
                  type="text"
                  value={editor.fields[field] ?? ''}
                  isInvalid={invalid === field}
                  onChange={(value) => edit({ ...editor, fields: { ...editor.fields, [field]: field === 'singleName' ? value : value || null } })}
                  autoComplete="off"
                >
                  <Label>{t[field]}</Label>
                  <Input aria-describedby={field === 'identityDocument'
                    ? invalid === field ? 'member-id-hint member-field-help' : 'member-id-hint'
                    : invalid === field ? 'member-field-help' : undefined} />
                  {field === 'identityDocument' && <span id="member-id-hint" className="text-sm text-[var(--color-muted)]">{t.idHint}</span>}
                  {invalid === field && (
                    <span id="member-field-help" className="form-error">
                      {field === 'identityDocument' ? t.idFormat : t.invalid}
                    </span>
                  )}
                </TextField>
              ),
            )}
            <MobileNumberField
              draft={editor.phone}
              isDisabled={disabled}
              invalid={invalid === 'mobile'}
              onDirty={(phone) => edit({ ...editor, phone })}
            />
          </fieldset>}
          {invalid && invalid !== 'mobile' && (
            <p role="alert" className="form-error mt-3">
              {t[invalid]} · {t.invalid}
            </p>
          )}
          {slots && showBreakdown && <MemberSaveResults results={results} />}
          <div className="member-card-footer">
            {/* Keep the submit button in place when the draft warning disappears. */}
            <p className="m-0 text-sm text-[var(--color-muted)]" style={{ visibility: unsaved ? 'visible' : 'hidden' }}>
              {memberSaveMessages[locale].timeout}
            </p>
            <div className="member-details-actions">
              {slots ? <>
                <Button type="submit" aria-busy={state === 'busy' || slots.busy} isDisabled={disabled || (!dirty && !slots.dirty)}>{cards.save}</Button>
              </> : <>
              <Button type="submit" isDisabled={disabled}>
                {t.save}
              </Button>
              <Button
                variant="ghost"
                isDisabled={!editor.etag || state !== 'ready'}
                onPress={() => {
                  if (window.confirm(t.confirm)) void write(null)
                }}
              >
                {t.remove}
              </Button>
              </>}
            </div>
          </div>
        </Form>
      ) : null}
  </>
  }
  return (
    <section ref={page} className="account-document member-details-page" data-sentry-block data-sentry-mask>
      {dataRouter ? <DirtyNavigationGuard dirty={unsaved} saving={saving} message={t.leave} /> : null}
      <div className="page-heading member-heading">
        <h1>{t.title}</h1>
        {!selfEnabled && <Link to="/profile">{t.back}</Link>}
      </div>
      {accessRetry}
      {expired && !suspended && <p role="status">{memberSaveMessages[locale].expired}</p>}
      {selfEnabled && editor?.session && state === 'failed' && !suspended && <div role="alert">
        <p>{t.failed}</p>
        <Button onPress={() => setRevision(n => n + 1)}>{t.retry}</Button>
      </div>}
      {selfEnabled && owner && editor?.session && send ? (
        <SelfProfileSections key={editor.session} owner={owner} session={editor.session}
          onResult={onResult} basicBusy={state !== 'ready'} basicDirty={dirty}
          paused={suspended || state === 'loading' || state === 'failed'} photoEnabled={photoEnabled}
          fillGender={gender => {
            if (state === 'ready' && editor.fields.gender === null && !editor.genderEdited) edit({...editor, fields:{...editor.fields, gender}})
          }}
          send={send} onDirty={setSectionDirty} onSaving={setSectionSaving} familyEnabled={familyEnabled} renderBasic={basic} />
      ) : suspended ? <Skeleton className="account-page-skeleton" label={t.loading} /> :
        <Card className="panel-card settings-card"><Card.Header><Card.Title>{t.title}</Card.Title></Card.Header>
          <Card.Content>{basic()}</Card.Content>
        </Card>}
    </section>
  )
}
