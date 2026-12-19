import { isRegistrationUuid } from '../lib/registration-companions'
import { registrationMessages } from '../i18n/registrations'
import { SelfProfileSections, type PersonalSlots } from './SelfProfileSections'
import { selfProfileMessages } from '../i18n/self-profile'
import { memberCardMessages } from '../i18n/member-cards'
import { MemberGenderSelect } from '../components/MemberGenderSelect'
import { DirtyNavigationGuard } from '../components/DirtyNavigationGuard'
import { MemberDraft, type Draft } from '../auth/member-draft'
import { AlertDialog, Button, Card, Form, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useContext, useEffect, useLayoutEffect, type RefObject, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, UNSAFE_DataRouterContext } from 'react-router-dom'
import { MobileNumberField } from '../components/MobileNumberField'
import { normalizeMobile, splitMobile } from '../lib/mobile-number'
import { useProfileUpdate } from '../lib/profile-update'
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
function normalizeID(value: string | null) {
  return (
    value
      ?.trim()
      .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .replace(/[a-z]/g, (c) => c.toUpperCase()) || null
  )
}

function normalized(editor: Draft) {
  const { fields, phone } = editor
  return {
    ...fields,
    familyName: fields.familyName?.trim() || null,
    givenName: fields.givenName?.trim() || null,
    identityDocument: normalizeID(fields.identityDocument),
    mobile: normalizeMobile(phone.number, phone.country),
  }
}

export function MemberDetailsPage({ visibleSession, draft, familyEnabled = false, selfEnabled = false, photoEnabled = false, suspended = false }: {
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
  const event = useLocation().state?.registrationEvent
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
  const [editor, setEditor] = useState<Draft>()
  const [dirty, setDirty] = useState(false)
  const [sectionDirty, setSectionDirty] = useState(false)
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
  useLayoutEffect(() => {
    if (!visibleSession || !selfEnabled || suspended || !client || !editor?.session || state !== 'ready') return
    visibleSession.current = signal => client.binding === editor.session ? client.sameSession(signal) : Promise.resolve(false)
    return () => { visibleSession.current = null }
  }, [visibleSession, selfEnabled, suspended, client, editor?.session, state])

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
  useProfileUpdate(state === 'ready' && !unsaved && !suspended && !editor?.pending)
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    if (!unsaved) return
    const leave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [unsaved])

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
                (Object.keys(empty) as Field[]).every((key) => pending.value?.[key] === result.details?.[key]))
          if (saved) {
            setNotice(pending.value === null ? 'cleared' : 'same')
          } else {
            setEditor(previous)
            setDirty(true)
            if (pending?.uncertain && previous.etag === result.etag) {
              setState('recover')
              setError('pending')
              return
            }
            if (pending || previous.etag !== result.etag) {
              setLatest(result)
              setState('compare')
              setError('conflict')
              return
            }
            setState('ready')
            return
          }
        }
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
  }, [client, owner, store, revision, suspended, selfEnabled])

  function edit(next: Draft) {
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
    setLatest(undefined)
    setState('ready')
  }
  async function write(input: MemberDetails | null) {
    if (!client || !editor || state !== 'ready' || (!input && !editor.etag)) return
    const controller = new AbortController()
    request.current = controller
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
      setNotice(input ? 'saved' : 'deleted')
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
          setError(caught.uncertain ? 'uncertain' : 'conflict')
          return
        }
      }
      if (dirty) store.save(editor)
      else store.clear()
      setState('ready')
      setError('notSent')
    } finally {
      client.onDispatch = undefined
    }
  }
  function submit(event: FormEvent<HTMLFormElement>, slots?: PersonalSlots) {
    event.preventDefault()
    if (!editor || state !== 'ready') return
    const input = normalized(editor)
    input.gender ??= 'male'
    if (slots && !slots.validate()) return
    if ((!slots || dirty) && !isMemberDetails(input)) {
      const first = (Object.keys(empty) as Field[]).find((key) => !isMemberDetails({ ...empty, [key]: input[key] }))
      setInvalid(first)
      setError('invalid')
      if (first) (event.currentTarget.elements.namedItem(first) as HTMLElement | null)?.focus()
      return
    }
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
        <div>
          <ul>
            {(Object.keys(empty) as Field[])
              .filter((key) => editor && normalized(editor)[key] !== (latest.details ?? empty)[key])
              .map((key) => (
                <li key={key}>{t[key]}</li>
              ))}
          </ul>
          <Button onPress={() => choose(true)}>{t.keep}</Button>
          <Button onPress={() => choose(false)}>{t.latest}</Button>
        </div>
      )}
      {state === 'loading' ? (
        <Skeleton className="account-page-skeleton" label={t.loading} />
      ) : editor ? (
        <Form onSubmit={event => submit(event, slots)} autoComplete="off">
          <fieldset disabled={disabled} className="member-details-fields">
            <legend className="sr-only">{t.title}</legend>
            {slots && <div className="member-wide flex flex-wrap items-center justify-between gap-2">
              <h3>{labels.basic}</h3>
              {editor.etag && <AlertDialog title={labels.clearBasic} description={labels.confirmBasic}
                trigger={<Button variant="ghost" aria-label={labels.clearBasic} isDisabled={disabled}>{t.remove}</Button>}
                closeLabel={authLabels.cancel} cancelLabel={authLabels.cancel} confirmLabel={t.remove}
                onConfirm={() => write(null)} />}
            </div>}
            {(['familyName', 'givenName', 'gender', 'identityDocument'] as const).map((field) =>
              field === 'gender' ? (
                <div className={slots ? 'member-person-row' : undefined} key={field}>
                {slots?.birth}
                <MemberGenderSelect
                  value={editor.fields.gender}
                  isDisabled={disabled}
                  onChange={gender => edit({ ...editor, fields: { ...editor.fields, gender } })}
                />
                </div>
              ) : (
                <TextField
                  key={field}
                  className={field === 'identityDocument' ? 'member-identity' : undefined}
                  name={field}
                  type="text"
                  value={editor.fields[field] ?? ''}
                  isInvalid={invalid === field}
                  onChange={(value) => edit({ ...editor, fields: { ...editor.fields, [field]: value || null } })}
                  autoComplete="off"
                >
                  <Label>{t[field]}</Label>
                  <Input aria-describedby={invalid === field ? 'member-field-help' : undefined} />
                  {invalid === field && (
                    <span id="member-field-help" className="form-error">
                      {field === 'identityDocument' ? t.idFormat : t.invalid}
                    </span>
                  )}
                </TextField>
              ),
            )}
            {slots && <><div className="member-wide">{slots.feedback}</div>
              <h3 className="member-subsection">{cards.contact}</h3></>}
            <MobileNumberField
              draft={editor.phone}
              isDisabled={disabled}
              invalid={invalid === 'mobile'}
              onDirty={(phone) => edit({ ...editor, phone })}
            />
            {slots && <div className="member-wide">{slots.address}</div>}
          </fieldset>
          {slots?.emergency}
          {invalid && (
            <p role="alert" className="form-error">
              {t[invalid]} · {t.invalid}
            </p>
          )}
          <div className="member-details-actions">
            {slots ? <>
              <Button type="submit" isDisabled={disabled || (!dirty && !slots.dirty)}>{cards.save}</Button>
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
        </Form>
      ) : null}
  </>
  }
  return (
    <section ref={page} className="account-document member-details-page" data-sentry-block data-sentry-mask>
      {dataRouter ? <DirtyNavigationGuard dirty={unsaved} message={t.leave} /> : null}
      <div className="page-heading member-heading">
        <h1>{t.title}</h1>
        {isRegistrationUuid(event)
          ? <Link to={'/registrations#event-' + event}>{registrationMessages[locale].back} · {registrationMessages[locale].title}</Link>
          : !selfEnabled && <Link to="/profile">{t.back}</Link>}
      </div>
      {selfEnabled && editor?.session && state === 'failed' && !suspended && <div role="alert">
        <p>{t.failed}</p>
        <Button onPress={() => setRevision(n => n + 1)}>{t.retry}</Button>
      </div>}
      {selfEnabled && owner && editor?.session && send ? (
        <SelfProfileSections key={editor.session} owner={owner} session={editor.session}
          paused={suspended || state === 'loading' || state === 'failed'} photoEnabled={photoEnabled}
          fillGender={gender => {
            if (state === 'ready' && editor.fields.gender === null) edit({...editor, fields:{...editor.fields, gender}})
          }}
          send={send} onDirty={setSectionDirty} familyEnabled={familyEnabled} renderBasic={basic} />
      ) : suspended ? <Skeleton className="account-page-skeleton" label={t.loading} /> :
        <Card className="panel-card settings-card"><Card.Header><Card.Title>{t.title}</Card.Title></Card.Header>
          <Card.Content>{basic()}</Card.Content>
        </Card>}
    </section>
  )
}
