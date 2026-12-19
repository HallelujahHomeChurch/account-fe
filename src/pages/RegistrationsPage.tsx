import { useLocation } from 'react-router-dom'
import { RegistrationWindows } from './RegistrationWindows'
import { RegistrationFormPilot } from './RegistrationFormPilot'
import type { MemberTransportFetch } from '../lib/member-details'
import { Button, Card, Skeleton } from '@hallelujahhomechurch/ui'
import { QRCodeSVG } from 'qrcode.react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/auth-context'
import { useLocale } from '../i18n/locale-context'
import { registrationMessages } from '../i18n/registrations'
import { companionMessages } from '../i18n/companions'
import { RegistrationCompanionPanel } from './RegistrationCompanionPanel'
import { isRegistrationUuid, validCompanions, type CompanionAction } from '../lib/registration-companions'
import type { MyRegistrationPage, RegistrationPreferences, RegistrationCompanions } from '../lib/operations-api'

type Entry = MyRegistrationPage['rows'][number]
type PreferenceChange = { action: 'ticket'; ticket: 'self' | 'group' } | { action: 'withdraw' } | { action: 'reminders'; allow: boolean; email?: boolean }
type Selection = { entry: Entry; subject: string; preferences: RegistrationPreferences }
type CompanionSelection = { entry: Entry; subject: string; group: RegistrationCompanions }
type Action = { entry: Entry; subject: string; companion: CompanionAction; revision?: string } | { entry: Entry; subject: string; setting: { action: 'query' } | PreferenceChange; revision?: string } | { entry: Entry; subject: string } | { entry: Entry; cancel: true }
type Problem = 'invitation' | 'denied' | 'failed' | 'stale' | 'uncertain'
const pageSize = 5

// Only server-issued aliases identify people. Array order must match the subject order.
function windowLabels(entry: Entry, labels: string[]) {
  const prefix = '報名 ' + entry.entryId.slice(0, 8).toUpperCase()
  return labels.length > 0 && labels.length <= 100 && labels.every((label, i) =>
    label === (labels.length === 1 ? prefix : prefix + ' · ' + (i + 1)))
}

function participantLabels(entry: Entry) {
  const { subjects, labels } = entry
  if (!Array.isArray(labels) || labels.length !== subjects.length
    || new Set(subjects).size !== subjects.length || new Set(labels).size !== labels.length
    || (!windowLabels(entry, labels) && subjects.some((_, i) => typeof labels[i] !== 'string' || !/^報名 [A-F0-9]{8}$/.test(labels[i])))) return undefined
  return labels
}

function problem(error: unknown, writing: boolean): Problem {
  const status = (error as { status?: number } | null)?.status
  if (status === 401 || status === 403) return 'denied'
  if (status === 409 || status === 412 || status === 410) return 'stale'
  return writing ? 'uncertain' : 'failed'
}

export function RegistrationsPage({ pilot }: { pilot?: { owner: string; send: MemberTransportFetch; selfService?: boolean; hasAuthenticator?: boolean; checking?: boolean } }) {
  const { operationsApi } = useAuth()
  const { locale, messages } = useLocale()
  const t = registrationMessages[locale]
  const { hash } = useLocation()
  const selectedEvent = hash.startsWith('#event-') ? hash.slice(7) : undefined
  const [page, setPage] = useState(1)
  const [data, setData] = useState<MyRegistrationPage>()
  const [error, setError] = useState<Problem>()
  const [confirm, setConfirm] = useState<Entry>()
  const [pass, setPass] = useState<{ subject: string; entry: Entry; code: string }>()
  const [selection, select] = useState<Selection>()
  const [companions, setCompanions] = useState<CompanionSelection>()
  const c = companionMessages[locale]
  useEffect(() => {
    const expiry = companions?.group.expiresAt
    if (!expiry) return
    const timer = window.setTimeout(() => setCompanions(undefined), Date.parse(expiry) - Date.now())
    return () => window.clearTimeout(timer)
  }, [companions])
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
    select(undefined)
    setCompanions(undefined)
    setData(undefined)
    setError(undefined)
    setPass(undefined)
    setConfirm(undefined)
    setBusy(false)
  }, [])

  const request = useCallback(async (action?: Action) => {
    if (active.current || (action && !participantLabels(action.entry))) return
    if (!action) clear()
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    const writing = !!action && !('setting' in action && action.setting.action === 'query')
      && !('companion' in action && action.companion.action === 'query')
    const timer = window.setTimeout(() => {
      clear()
      setError(writing ? 'uncertain' : 'failed')
    }, 20000)
    signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
    setBusy(true)
    try {
      if (action) {
        const { entry } = action
        const { eventId, eventVersion, entryId, entryVersion } = entry
        setPass(undefined)
        select(undefined)
        setConfirm(undefined)
        setCompanions(undefined)
        if ('companion' in action) {
          const { subject, companion, revision } = action
          const group = await operationsApi.myRegistrationCompanions(eventId, {
            eventVersion, entryId, subjectId: subject, ...companion, ...(revision && { revision }),
          }, signal)
          if (signal.aborted) return
          if (!validCompanions(group, companion, revision, entry.endsAt)) throw new Error()
          setCompanions({ subject, entry, group })
          return
        }
        if ('setting' in action) {
          const { subject, setting, revision } = action
          const preferences = await operationsApi.myRegistrationPreferences(eventId, {
            eventVersion, entryId, subjectId: subject, ...setting, ...(revision && { revision }),
          }, signal)
          if (signal.aborted) return
          const { travel, reminders, email, emailAvailable, latestReminder, ticket, pending, revision: next } = preferences
          if (typeof travel !== 'boolean' || typeof reminders !== 'boolean'
            || [email, emailAvailable].some(value => value !== undefined && typeof value !== 'boolean')
            || (email && !reminders)
            || (latestReminder !== undefined && (!reminders || typeof latestReminder !== 'string'
              || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(latestReminder)
              || !Number.isFinite(Date.parse(latestReminder))))
            || (next !== undefined && !isRegistrationUuid(next))
            || ((writing || pending || ticket || reminders) && !next)
            || (writing && next === revision)
            || [pending, ticket].some(value => value !== undefined && (!travel || !['self', 'group'].includes(value)))
            || (setting.action === 'reminders' && (setting.allow !== reminders || !!setting.email !== !!email))
            || (setting.action === 'ticket' && pending !== setting.ticket)
            || (setting.action === 'withdraw' && pending)) throw new Error()
          select({ subject, entry, preferences })
          return
        }
        if ('subject' in action) {
          const { subject } = action
          const { code } = await operationsApi.issueMyRegistrationPass(eventId, { eventVersion, entryId, subjectId: subject }, signal)
          if (!isRegistrationUuid(code)) throw new Error()
          if (!signal.aborted) setPass({ subject, entry, code })
          return
        }
        const result = await operationsApi.requestMyRegistrationCancellation(eventId, entryId, {
          eventVersion, entryVersion, operationId: crypto.randomUUID(),
        }, signal)
        if (signal.aborted) return
        if (result.entryId !== entryId || result.state !== 'cancel_pending'
          || !isRegistrationUuid(result.entryVersion) || result.entryVersion === entryVersion
          || typeof result.full !== 'boolean' || typeof result.late !== 'boolean') throw new Error()
        setConfirm(undefined)
        setData(undefined)
      }
      const result = await operationsApi.queryMyRegistrations({ page, pageSize }, signal)
      if (signal.aborted) return
      if (!Array.isArray(result.rows) || !Number.isSafeInteger(result.total) || result.total < result.rows.length || typeof result.intakeEnabled !== 'boolean'
        || result.rows.some(row => !['pending', 'confirmed', 'cancel_pending'].includes(row.state)
          || !Number.isFinite(Date.parse(row.endsAt)) || !Array.isArray(row.subjects) || !row.subjects.length
          || ![row.eventId, row.entryId, row.eventVersion, row.entryVersion].every(isRegistrationUuid)
          || row.subjects.some(id => typeof id !== 'string' || !id))) throw new Error()
      if (page > 1 && result.rows.length === 0) setPage(1)
      else setData(result)
    } catch (cause) {
      if (signal.aborted) return
      clear()
      const issue = problem(cause, writing)
      setError(issue === 'stale' && action && 'companion' in action && action.companion.action === 'join' ? 'invitation' : issue)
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
      {error && <p className="form-error" role="alert">{error === 'invitation' ? c.invalid : t[error]}</p>}
      {!data && !error && <Skeleton className="account-page-skeleton" label={messages.profile.loading} />}
      {pilot?.selfService && operationsApi.windows && operationsApi.registrationForms
        ? <RegistrationWindows selectedEvent={selectedEvent} {...pilot} api={operationsApi.windows} client={operationsApi.registrationForms} reload={() => void request()} />
        : data?.intakeEnabled === false && <p role="status">{t.closed}</p>}
      {import.meta.env.DEV && import.meta.env.VITE_REGISTRATION_PILOT === '1'
        && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
        && pilot && operationsApi.registrationForms && (data || pilot.selfService) && !error &&
        <RegistrationFormPilot key={String(pilot.selfService)} {...pilot} client={operationsApi.registrationForms}
          paused={pilot.checking || !data} intake={data?.intakeEnabled === true} />}
      {selectedEvent === undefined && data?.total === 0 && <p role="status">{t.empty}</p>}
      {data?.rows.filter(entry => selectedEvent === undefined || entry.eventId === selectedEvent).map(entry => {
        const labels = participantLabels(entry)
        const eventCode = entry.eventId.slice(0, 8).toUpperCase()
        const entryCode = entry.entryId.slice(0, 8).toUpperCase()
        const selected = selection?.entry === entry ? selection : undefined
        const prefs = selected?.preferences
        const change = (setting: PreferenceChange) => {
          if (selected) void request({ entry, subject: selected.subject, setting, revision: prefs?.revision })
        }
        const linked = companions?.entry === entry ? companions : undefined
        const activePass = pass?.entry === entry ? pass : undefined
        const passTitle = labels && activePass ? t.pass + ' · ' + labels[entry.subjects.indexOf(activePass.subject)] : ''
        const canCheckIn = entry.state !== 'pending' && Date.parse(entry.endsAt) > Date.now()
        return (
          <Card key={entry.entryId} className="panel-card settings-card wrap-anywhere">
            <Card.Header>
              <Card.Title>{t.event} · {eventCode}</Card.Title>
            </Card.Header>
            <Card.Content className="grid gap-3">
              <p>{t.entry} · {entryCode}</p>
              <p>{t.ends} · <time dateTime={entry.endsAt}>{new Date(entry.endsAt).toLocaleString(locale, {dateStyle: 'medium', timeStyle: 'short'})}</time></p>
              <p role="status">{t[entry.state]}</p>
              {labels && entry.state !== 'pending' && Array.isArray(entry.groups) && entry.groups.map(group => {
                const label = labels[entry.subjects.indexOf(group.subjectId)]
                if (!label) return null
                return <div key={JSON.stringify([label, group.category, group.name, group.details])}>
                  <strong>{label} · {group.category} · {group.name}</strong>
                  {group.details && <p>{group.details}</p>}
                </div>
              })}
              {!labels ? <p role="alert">{t.noLabels}</p> : confirm === entry ? (
                <div className="grid gap-3">
                  <div role="alert">
                    <p>{t.confirm}</p>
                    <p>{t.event} · {eventCode}</p>
                    <p>{t.entry} · {entryCode}</p>
                    <p>{t.participants} · {labels.length}</p>
                    <ul>{labels.map(label => <li key={label}>{label}</li>)}</ul>
                  </div>
                  <Button isDisabled={busy} onPress={() => setConfirm(undefined)} variant="secondary">{t.back}</Button>
                  <Button isDisabled={busy} onPress={() => void request({ entry, cancel: true })}>{t.send}</Button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-3">
                  {canCheckIn ? labels.map((label, i) => (
                    <Button key={label} isDisabled={busy} onPress={() => { setConfirm(undefined); void request({ entry, subject: entry.subjects[i] }) }}>
                      {t.pass} · {label}
                    </Button>
                  )) : <ul>{labels.map(label => <li key={label}>{label}</li>)}</ul>}
                  {entry.state === 'confirmed' && <Button variant="secondary" isDisabled={busy} onPress={() => { select(undefined); setPass(undefined); setCompanions(undefined); setConfirm(entry) }}>{t.cancel}</Button>}
                </div>
              )}
              {labels && (data.preferencesEnabled === true || (!!operationsApi.windows && windowLabels(entry, labels))) && canCheckIn && confirm !== entry && (
                linked ? <RegistrationCompanionPanel familyOnly={!data.preferencesEnabled}
                  label={labels[entry.subjects.indexOf(linked.subject)]}
                  group={linked.group}
                  onClose={() => setCompanions(undefined)}
                  onChange={companion => void request({
                    entry, subject: linked.subject, companion,
                    revision: companion.action === 'query' ? undefined : linked.group.revision,
                  })}
                /> : selected && prefs ? <div className="grid gap-3">
                  <strong>{t.settings} · {labels[entry.subjects.indexOf(selected.subject)]}</strong>
                  {prefs.travel && <>
                    <p>{t.current} · {t[prefs.ticket ?? 'none']}</p>
                    {prefs.pending ? <>
                      <p role="status">{t.pending} · {t[prefs.pending]}</p>
                      <Button variant="secondary" isDisabled={busy} onPress={() => change({ action: 'withdraw' })}>{t.withdraw}</Button>
                    </> : <div className="flex flex-wrap gap-3">
                      {prefs.ticket !== 'group' && <Button isDisabled={busy} onPress={() => change({ action: 'ticket', ticket: 'group' })}>{t.requestGroup}</Button>}
                      {prefs.ticket !== 'self' && <Button isDisabled={busy} onPress={() => change({ action: 'ticket', ticket: 'self' })}>{t.requestSelf}</Button>}
                    </div>}
                  </>}
                  <p>{t.hint}</p>
                  {prefs.latestReminder && <p role="status">{t.latest} · <time dateTime={prefs.latestReminder}>
                    {new Date(prefs.latestReminder).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}
                  </time></p>}
                  {prefs.reminders && (prefs.email || prefs.emailAvailable) && <Button variant="secondary" isDisabled={busy}
                    onPress={() => change({ action: 'reminders', allow: true, email: !prefs.email })}>
                    {prefs.email ? t.stopEmail : t.allowEmail}
                  </Button>}
                  <Button isDisabled={busy} onPress={() => change({ action: 'reminders', allow: !prefs.reminders })}>
                    {prefs.reminders ? t.stop : t.allow}
                  </Button>
                  <Button variant="secondary" isDisabled={busy} onPress={() => select(undefined)}>{t.back}</Button>
                </div> : <div className="flex flex-wrap gap-3">
                  {data.preferencesEnabled && labels.map((label, i) => <Button key={label} isDisabled={busy} variant="secondary"
                    onPress={() => void request({ entry, subject: entry.subjects[i], setting: { action: 'query' } })}>
                    {t.settings} · {label}
                  </Button>)}
                  {labels.map((label, i) => <Button key={label} isDisabled={busy} variant="secondary"
                    onPress={() => void request({ entry, subject: entry.subjects[i], companion: { action: 'query' } })}>
                    {c.title} · {label}
                  </Button>)}
                </div>
              )}
              {labels && activePass && <div className="grid gap-3">
                <QRCodeSVG
                  aria-label={passTitle}
                  className="mx-auto h-auto max-w-full"
                  level="M"
                  ref={qr}
                  marginSize={4}
                  size={224}
                  value={activePass.code}
                />
                <p role="status">{passTitle} <code className="block wrap-anywhere">{activePass.code}</code></p>
                <Button onPress={() => setPass(undefined)} variant="secondary">{t.hide}</Button>
              </div>}
            </Card.Content>
          </Card>
        )
      })}
      {selectedEvent === undefined && (data || error) && <div className="flex flex-wrap gap-3">
        {data && page > 1 && <Button isDisabled={busy} onPress={() => { clear(); setPage(page - 1) }}>{t.prev}</Button>}
        <Button isDisabled={busy} variant="secondary" onPress={() => void request()}>{t.reload}</Button>
        {data && page * pageSize < data.total && <Button isDisabled={busy} onPress={() => { clear(); setPage(page + 1) }}>{t.next}</Button>}
      </div>}
    </section>
  )
}
