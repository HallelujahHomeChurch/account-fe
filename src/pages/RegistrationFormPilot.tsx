import { Button, Card, Input, Label, TextField } from '@hallelujahhomechurch/ui'
import { useContext, useEffect, useRef, useState } from 'react'
import { UNSAFE_DataRouterContext } from 'react-router-dom'
import { DirtyNavigationGuard } from '../components/DirtyNavigationGuard'
import { RegistrationAnswer } from '../components/RegistrationAnswer'
import { useLocale } from '../i18n/locale-context'
import { sectionMessages } from '../i18n/sections'
import { familyMessages } from '../i18n/family'
import { memberDetailsMessages } from '../i18n/member-details'
import { registrationMessages } from '../i18n/registrations'
import { formMessages } from '../i18n/registration-form'
import { MemberSubjectClient, type MemberTransportFetch, type ProfileSubject } from '../lib/member-details'
import { memberDeadline } from '../lib/member-deadline'
import type { RegistrationFormClient } from '../lib/operations-api'
import { project, validate, type Draft } from '../lib/registration-form'

type EventForm = Awaited<ReturnType<RegistrationFormClient['listRegistrationForms']>>['rows'][number]
type Review = Awaited<ReturnType<RegistrationFormClient['reviewRegistrationForm']>>
type Props = {
  owner: string
  send: MemberTransportFetch
  client: RegistrationFormClient
  intake: boolean
  // Only a test harness can supply the final action. Account never injects it.
  testSubmit?: RegistrationFormClient['submitMyRegistration']
}

function cutoff(row: EventForm) {
  return Math.min(Date.parse(row.visibleUntil), Date.parse(row.endsAt))
}

const maxBodyBytes = 64 * 1024
function overLimit(body: object) {
  return new TextEncoder().encode(JSON.stringify(body)).byteLength - maxBodyBytes
}

function enabled(value: unknown) { return value === true }

export function RegistrationFormPilot(props: Props) {
  const { locale } = useLocale()
  const t = formMessages[locale]
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState('')
  function close(message = '') {
    setNotice(message)
    setOpen(false)
  }
  useEffect(() => {
    const hide = () => close()
    const visibility = () => { if (document.hidden) hide() }
    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  if (open) return <Editor {...props} close={close} />
  return <div className="grid gap-3">
    {notice && <p role="alert">{notice}</p>}
    <Button onPress={() => setOpen(true)}>{t.start}</Button>
  </div>
}

function Editor({ owner, send, client, intake, testSubmit, close }: Props & { close: (message?: string) => void }) {
  const { locale } = useLocale()
  const t = formMessages[locale]
  const r = registrationMessages[locale]
  const s = sectionMessages[locale]
  const leave = memberDetailsMessages[locale].leave
  const router = useContext(UNSAFE_DataRouterContext)
  const [directory] = useState(() => new MemberSubjectClient(send, owner))
  const [code, setCode] = useState('')
  const [people, setPeople] = useState<ProfileSubject[]>([])
  const [checked, setChecked] = useState<string[]>([])
  const [events, setEvents] = useState<EventForm[]>()
  const [event, setEvent] = useState<EventForm>()
  const [draft, setDraft] = useState<Draft>({})
  const [page, setPage] = useState(0)
  const [review, setReview] = useState<Review>()
  const [invalid, setInvalid] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const selected = people.filter(p => checked.includes(p.subjectId))
  const subjects = selected.map(p => p.subjectId)
  const projected = event && project(event.form, subjects.length, draft)
  const dirty = !!Object.keys(draft).length
  const submit = import.meta.env.MODE === 'test' && intake && enabled(event?.submissionEnabled)
    && enabled(review?.submissionEnabled) && !review?.full ? testSubmit : undefined
  const label = (person: ProfileSubject) => person.kind === 'self' ? s.self
    : familyMessages[locale][person.kind] + ' · ' + person.subjectId.slice(0, 8).toUpperCase()

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  useEffect(() => {
    if (!events?.length) return
    const end = event ? cutoff(event) : Math.min(...events.map(cutoff))
    let timer: number
    function check() {
      if (end <= Date.now()) close(r.stale)
      else timer = window.setTimeout(check, Math.min(end - Date.now(), 2_147_483_647))
    }
    check()
    return () => window.clearTimeout(timer)
  }, [close, event, events, r.stale])

  function locate(key: string) {
    const index = projected?.pages.findIndex(p => p.fields.some(f => f.key === key)) ?? -1
    if (index < 0) return setProblem(t.invalid)
    setPage(index)
    setInvalid(key)
    requestAnimationFrame(() => {
      const wrapper = document.getElementById('answer-' + key)
      const field = wrapper?.querySelector<HTMLElement>('input,textarea,button') ?? wrapper
      field?.focus()
    })
  }

  function shorten(bytes?: number) {
    setReview(undefined)
    setProblem(bytes ? t.tooLarge + ' (+' + bytes + ' B)' : t.tooLarge)
  }

  async function run(action: 'verify' | 'find' | 'review' | 'submit') {
    if (request.current || document.hidden) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setCode('')
    setProblem('')
    setInvalid('')
    let writing = false
    try {
      await memberDeadline(controller.signal, async signal => {
        if (action === 'verify') {
          const rows = await directory.subjects(code, signal)
          signal.throwIfAborted()
          setPeople(rows)
          return
        }
        const current = await directory.sameSession(signal).catch(() => false)
        signal.throwIfAborted()
        if (!current) return close(r.denied)
        if (!subjects.length) return
        if (action === 'find') {
          const response = await client.listRegistrationForms({ subjects }, signal)
          signal.throwIfAborted()
          setEvents(response.rows.filter(row => cutoff(row) > Date.now() && row.form.Pages.length > 0))
          return
        }
        if (!event || !projected || !(cutoff(event) > Date.now())) return close(r.stale)
        const { eventId, eventVersion, programRevision, surfaceRevision } = event
        const { common, people: answers } = projected
        const application = { programRevision, surfaceRevision, common, people: answers }
        if (action === 'review') {
          const body = { eventVersion, subjects, ...application }
          const excess = overLimit(body)
          if (excess > 0) return shorten(excess)
          const result = await client.reviewRegistrationForm(eventId, body, signal)
          signal.throwIfAborted()
          if (cutoff(event) <= Date.now()) return close(r.stale)
          if (!['pending', 'confirmed'].includes(result.state) || typeof result.full !== 'boolean' || typeof result.late !== 'boolean') throw new Error()
          setReview(result)
        } else if (submit && review) {
          const body = { eventVersion, subjects, operationId: crypto.randomUUID(), application }
          const excess = overLimit(body)
          if (excess > 0) return shorten(excess)
          writing = true
          const result = await submit(eventId, body, signal)
          signal.throwIfAborted()
          close(result.state === 'pending' || result.state === 'confirmed' ? r[result.state] : r.uncertain)
        }
      })
    } catch (error) {
      if (controller.signal.aborted) return
      const issue = error as { status?: number; question?: string; person?: number }
      if (issue?.status === 413) return shorten()
      if (writing) return close(r.uncertain)
      if (issue?.status === 401 || issue?.status === 403) return close(r.denied)
      if ([404, 409, 410, 412].includes(issue?.status ?? 0)) return close(r.stale)
      if (issue?.status === 422) return locate(issue.person + ':' + issue.question)
      setProblem(action === 'verify' ? s.failed : r.failed)
    } finally {
      request.current = null
      setBusy(false)
    }
  }

  function advance() {
    if (!projected) return
    const invalid = projected.pages[page].fields.find(validate)
    if (invalid) return locate(invalid.key)
    setProblem('')
    if (page < projected.pages.length - 1) setPage(page + 1)
    else void run('review')
  }

  return <Card className="panel-card settings-card wrap-anywhere">
    <Card.Content className="grid min-w-0 gap-4">
      {router && <DirtyNavigationGuard dirty={dirty} message={leave} />}
      <h2 className="text-xl font-semibold">{t.start}</h2>
      <p>{t.hint}</p>
      {!people.length ? <>
        <TextField value={code} onChange={setCode} isDisabled={busy}>
          <Label>{s.code}</Label>
          <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} />
        </TextField>
        <Button isDisabled={busy || !/^\d{6}$/.test(code)} onPress={() => void run('verify')}>{s.unlock}</Button>
      </> : !events ? <>
        <fieldset disabled={busy}><legend>{r.participants}</legend>
          {people.map(person => <label key={person.subjectId} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={checked.includes(person.subjectId)} onChange={e =>
              setChecked(e.target.checked ? [...checked, person.subjectId] : checked.filter(id => id !== person.subjectId))} />
            {label(person)}
          </label>)}
        </fieldset>
        <Button isDisabled={busy || !subjects.length} onPress={() => void run('find')}>{t.find}</Button>
      </> : !event ? <>
        <p>{selected.map(label).join(' / ')}</p>
        {!events.length && <p role="status">{t.empty}</p>}
        {events.map(row => <Button key={row.eventId} onPress={() => setEvent(row)}>
          {row.form.Pages[0].Title} · {row.eventId.slice(0, 8).toUpperCase()}
        </Button>)}
        <Button variant="secondary" onPress={() => setEvents(undefined)}>{r.back}</Button>
      </> : projected && <>
        <p>{selected.map(label).join(' / ')}</p>
        {review && <div role="status" className="grid gap-2">
          <strong>{t.preview}</strong>
          <p>{t.expected} · {r[review.state]} {review.late && t.late} {review.full && t.full}</p>
        </div>}
        {projected.pages.map(({ title, fields }, index) => (review || page === index) && <section key={index} className="grid gap-4">
          <h3 className="font-semibold">{index + 1} / {projected.pages.length} · {title}</h3>
          {fields.map(field => <RegistrationAnswer key={field.key} field={field} reviewing={!!review}
            scope={field.person < 0 ? t.shared : label(selected[field.person])} disabled={busy} invalid={invalid === field.key}
            change={values => {
              setInvalid('')
              setProblem('')
              setDraft(project(event.form, subjects.length, { ...draft, [field.key]: values }).draft)
            }} />)}
        </section>)}
        {review ? <>
          <Button isDisabled={busy} onPress={() => { setReview(undefined); setPage(0) }}>{t.edit}</Button>
          {submit && <Button isDisabled={busy} onPress={() => void run('submit')}>{r.send}</Button>}
        </> : <div className="flex flex-wrap gap-3">
          <Button variant="secondary" isDisabled={busy} onPress={() => {
            if (page > 0) setPage(page - 1)
            else if (!dirty || window.confirm(leave)) { setEvent(undefined); setDraft({}) }
            setInvalid('')
            setProblem('')
          }}>{page ? r.prev : r.back}</Button>
          <Button isDisabled={busy} onPress={advance}>{page < projected.pages.length - 1 ? r.next : t.review}</Button>
        </div>}
      </>}
      {problem && <p className="form-error" role="alert">{problem}</p>}
      <Button variant="secondary" isDisabled={busy} onPress={() => { if (!dirty || window.confirm(leave)) close() }}>{t.clear}</Button>
    </Card.Content>
  </Card>
}
