import { Button, Card, Skeleton } from '@hallelujahhomechurch/ui'
import { QRCodeSVG } from 'qrcode.react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/auth-context'
import { useLocale } from '../i18n/locale-context'
import { registrationMessages } from '../i18n/registrations'
import type { MyRegistrationPage } from '../lib/operations-api'

type Entry = MyRegistrationPage['rows'][number]
type Action = { entry: Entry; subject: string } | { entry: Entry; cancel: true }
type Problem = 'denied' | 'failed' | 'stale' | 'uncertain'
const pageSize = 5

function problem(error: unknown, writing: boolean): Problem {
  const status = (error as { status?: number } | null)?.status
  if (status === 401 || status === 403) return 'denied'
  if (status === 409 || status === 412 || status === 410) return 'stale'
  return writing ? 'uncertain' : 'failed'
}

export function RegistrationsPage() {
  const { operationsApi } = useAuth()
  const { locale, messages } = useLocale()
  const t = registrationMessages[locale]
  const [page, setPage] = useState(1)
  const [data, setData] = useState<MyRegistrationPage>()
  const [error, setError] = useState<Problem>()
  const [confirm, setConfirm] = useState<Entry>()
  const [pass, setPass] = useState<{ subject: string; entry: Entry; code: string }>()
  const [busy, setBusy] = useState(false)
  const qr = useRef<SVGSVGElement>(null)
  useEffect(() => {
    // Keep the full code clear of the fixed mobile navigation.
    if (pass) qr.current?.scrollIntoView?.({ block: 'center' })
  }, [pass])

  const active = useRef<AbortController | null>(null)

  const clear = useCallback(() => {
    active.current?.abort()
    active.current = null
    setData(undefined)
    setError(undefined)
    setPass(undefined)
    setConfirm(undefined)
    setBusy(false)
  }, [])

  const request = useCallback(async (action?: Action) => {
    if (active.current) return
    if (!action) clear()
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    const timer = window.setTimeout(() => {
      clear()
      setError(action ? 'uncertain' : 'failed')
    }, 20000)
    signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
    setBusy(true)
    try {
      if (action) {
        const { entry } = action
        const { eventId, eventVersion, entryId, entryVersion } = entry
        setPass(undefined)
        if ('subject' in action) {
          const { subject } = action
          const { code } = await operationsApi.issueMyRegistrationPass(eventId, { eventVersion, subjectId: subject }, signal)
          if (typeof code !== 'string' || !code || code.length > 64) throw new Error()
          if (!signal.aborted) setPass({ subject, entry, code })
          return
        }
        const result = await operationsApi.requestMyRegistrationCancellation(eventId, entryId, {
          eventVersion, entryVersion, operationId: crypto.randomUUID(),
        }, signal)
        if (signal.aborted) return
        if (result.entryId !== entryId || result.state !== 'cancel_pending') throw new Error()
        setConfirm(undefined)
        setData(undefined)
      }
      const result = await operationsApi.queryMyRegistrations({ page, pageSize }, signal)
      if (signal.aborted) return
      if (!Array.isArray(result.rows) || !Number.isSafeInteger(result.total) || result.total < result.rows.length || typeof result.intakeEnabled !== 'boolean'
        || result.rows.some(row => !['pending', 'confirmed', 'cancel_pending'].includes(row.state)
          || !Number.isFinite(Date.parse(row.endsAt)) || !Array.isArray(row.subjects) || !row.subjects.length
          || !row.eventId || !row.entryId || !row.eventVersion || !row.entryVersion
          || row.subjects.some(id => typeof id !== 'string' || !id))) throw new Error()
      if (page > 1 && result.rows.length === 0) setPage(1)
      else setData(result)
    } catch (cause) {
      if (signal.aborted) return
      clear()
      setError(problem(cause, !!action))
    } finally {
      window.clearTimeout(timer)
      if (!signal.aborted) {
        active.current = null
        setBusy(false)
      }
    }
  }, [clear, operationsApi, page])

  useEffect(() => {
    const reload = () => { if (!document.hidden) void request() }
    const visibility = () => document.hidden ? clear() : reload()
    reload()
    window.addEventListener('pagehide', clear)
    window.addEventListener('pageshow', reload)
    window.addEventListener('focus', reload)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pagehide', clear)
      window.removeEventListener('pageshow', reload)
      window.removeEventListener('focus', reload)
      document.removeEventListener('visibilitychange', visibility)
      clear()
    }
  }, [clear, request])

  return (
    <section className="account-document registrations" data-sentry-block data-sentry-mask>
      <div className="page-heading"><h1>{t.title}</h1></div>
      {error && <p className="form-error" role="alert">{t[error]}</p>}
      {!data && !error && <Skeleton className="account-page-skeleton" label={messages.profile.loading} />}
      {data?.intakeEnabled === false && <p role="status">{t.closed}</p>}
      {data?.total === 0 && <p role="status">{t.empty}</p>}
      {data?.rows.map((entry, index) => (
        <Card key={entry.entryId} className="panel-card settings-card">
          <Card.Header>
            <Card.Title>{t.entry} {(page - 1) * pageSize + index + 1}</Card.Title>
          </Card.Header>
          <Card.Content className="grid gap-3">
            <p>{t.ends} · <time dateTime={entry.endsAt}>{new Date(entry.endsAt).toLocaleString(locale, {dateStyle: 'medium', timeStyle: 'short'})}</time></p>
            <p role="status">{t[entry.state]}</p>
            {confirm === entry ? <div className="grid gap-3">
              <p role="alert">{t.confirm}</p>
              <Button isDisabled={busy} onPress={() => setConfirm(undefined)} variant="secondary">{t.back}</Button>
              <Button isDisabled={busy} onPress={() => void request({ entry, cancel: true })}>{t.send}</Button>
            </div> : <div className="flex flex-wrap gap-3">
              {entry.state !== 'pending' && Date.parse(entry.endsAt) > Date.now() && entry.subjects.map((subject, i) =>
                <Button key={subject} isDisabled={busy} onPress={() => { setConfirm(undefined); void request({ entry, subject }) }}>
                  {t.pass} · {i + 1}
                </Button>)}
              {entry.state === 'confirmed' && <Button variant="secondary" isDisabled={busy} onPress={() => { setPass(undefined); setConfirm(entry) }}>{t.cancel}</Button>}
            </div>}
            {pass?.entry === entry && <div className="grid gap-3">
              <QRCodeSVG
                aria-label={t.pass + ' · ' + (entry.subjects.indexOf(pass.subject) + 1)}
                className="mx-auto h-auto max-w-full"
                level="M"
                ref={qr}
                marginSize={4}
                size={224}
                value={pass.code}
              />
              <p role="status">{t.pass} · {entry.subjects.indexOf(pass.subject) + 1} <code className="block wrap-anywhere">{pass.code}</code></p>
              <Button onPress={() => setPass(undefined)} variant="secondary">{t.hide}</Button>
            </div>}
          </Card.Content>
        </Card>
      ))}
      {(data || error) && <div className="flex flex-wrap gap-3">
        {data && page > 1 && <Button isDisabled={busy} onPress={() => { clear(); setPage(page - 1) }}>{t.prev}</Button>}
        <Button isDisabled={busy} variant="secondary" onPress={() => void request()}>{t.reload}</Button>
        {data && page * pageSize < data.total && <Button isDisabled={busy} onPress={() => { clear(); setPage(page + 1) }}>{t.next}</Button>}
      </div>}
    </section>
  )
}
