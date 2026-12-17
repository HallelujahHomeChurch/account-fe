import { MemberDraft, type Draft } from '../auth/member-draft'
import { Button, Card, Form, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useContext, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, UNSAFE_DataRouterContext, useBlocker } from 'react-router-dom'
import { MobileNumberField } from '../components/MobileNumberField'
import { normalizeMobile, splitMobile } from '../lib/mobile-number'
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

function DirtyNavigationGuard({ dirty, message }: { dirty: boolean; message: string }) {
  const blocker = useBlocker(dirty)
  useEffect(() => {
    if (blocker.state === 'blocked') {
      if (window.confirm(message)) blocker.proceed()
      else blocker.reset()
    }
  }, [blocker, message])
  return null
}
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

export function MemberDetailsPage({ draft }: { draft?: MemberDraft }) {
  const [local] = useState(() => new MemberDraft())
  const store = draft ?? local
  const auth = useAuth()
  const { locale } = useLocale()
  const t = memberDetailsMessages[locale]
  const dataRouter = useContext(UNSAFE_DataRouterContext)
  const owner = auth.profile?.id
  const supported = Boolean(
    globalThis.crypto?.subtle &&
    typeof crypto.randomUUID === 'function' &&
    typeof globalThis.AbortSignal?.prototype.throwIfAborted === 'function' &&
    typeof Intl.DisplayNames === 'function',
  )
  const client = useMemo(
    () =>
      supported && owner && auth.api.memberTransportFetch
        ? new MemberDetailsClient(auth.api.memberTransportFetch.bind(auth.api), owner)
        : null,
    [owner, auth.api, supported],
  )
  const [editor, setEditor] = useState<Draft>()
  const [dirty, setDirty] = useState(false)
  const [state, setState] = useState<'loading' | 'ready' | 'busy' | 'recover' | 'compare' | 'failed' | 'denied'>(
    'loading',
  )
  const [error, setError] = useState<keyof typeof t | ''>('')
  const [invalid, setInvalid] = useState<Field>()
  const [notice, setNotice] = useState<keyof typeof t | ''>('')
  const [latest, setLatest] = useState<Latest>()
  const [revision, setRevision] = useState(0)
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    if (!dirty) return
    const leave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [dirty])

  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    setEditor(undefined)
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
        setState('failed')
        setError('failed')
      })
    return () => {
      controller.abort()
      request.current?.abort()
      request.current = null
    }
  }, [client, owner, store, revision])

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
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editor || state !== 'ready') return
    const input = normalized(editor)
    if (!isMemberDetails(input)) {
      const first = (Object.keys(empty) as Field[]).find((key) => !isMemberDetails({ ...empty, [key]: input[key] }))
      setInvalid(first)
      setError('invalid')
      if (first) (event.currentTarget.elements.namedItem(first) as HTMLElement | null)?.focus()
      return
    }
    void write(input)
  }
  if (state === 'denied') return <Navigate replace to="/profile" />
  if (!supported) return <p role="alert">{t.unsupported}</p>
  return (
    <section className="account-document member-details-page" data-sentry-block data-sentry-mask>
      {dataRouter ? <DirtyNavigationGuard dirty={dirty} message={t.leave} /> : null}
      <div className="page-heading">
        <h1>{t.title}</h1>
      </div>
      <Link to="/profile">{t.back}</Link>
      {notice ? (
        <p className="form-notice" role="status">
          {t[notice]}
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
        <Card className="panel-card settings-card">
          <Card.Header>
            <Card.Title>{t.title}</Card.Title>
          </Card.Header>
          <Card.Content>
            <Form onSubmit={submit} autoComplete="off">
              <fieldset disabled={state !== 'ready'} className="member-details-fields">
                <legend className="sr-only">{t.title}</legend>
                {(['familyName', 'givenName', 'gender', 'identityDocument'] as const).map((field) =>
                  field === 'gender' ? (
                    <label key={field} className="member-gender-field">
                      {t.gender}
                      <select
                        name="gender"
                        value={editor.fields.gender ?? ''}
                        onChange={(e) =>
                          edit({
                            ...editor,
                            fields: { ...editor.fields, gender: (e.target.value as MemberDetails['gender']) || null },
                          })
                        }
                      >
                        <option value="">{t.unspecified}</option>
                        {(['male', 'female', 'other', 'prefer_not_to_say'] as const).map((gender) => (
                          <option key={gender} value={gender}>
                            {t[gender]}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <TextField
                      key={field}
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
                <MobileNumberField
                  draft={editor.phone}
                  isDisabled={state !== 'ready'}
                  invalid={invalid === 'mobile'}
                  onDirty={(phone) => edit({ ...editor, phone })}
                />
              </fieldset>
              {invalid && (
                <p role="alert" className="form-error">
                  {t[invalid]} · {t.invalid}
                </p>
              )}
              <div className="member-details-actions">
                <Button type="submit" isDisabled={state !== 'ready'}>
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
              </div>
            </Form>
          </Card.Content>
        </Card>
      ) : null}
    </section>
  )
}
