import { AnnualTicket } from '../components/AnnualTicket'
import { Button, Card } from '@hallelujahhomechurch/ui'
import { useEffect, useRef, useState } from 'react'
import type { RegistrationWindowDesk, RegistrationWindowDeskRow, RegistrationWindowMemberList, RegistrationWindowMode, RegistrationWindowSummary } from '@hallelujahhomechurch/operations-client'
import { windowMessages } from '../i18n/registration-window'
import { registrationMessages } from '../i18n/registrations'
import { useLocale } from '../i18n/locale-context'
import type { RegistrationFormClient, WindowClient } from '../lib/operations-api'
import type { MemberTransportFetch } from '../lib/member-details'
import { RegistrationFormPilot } from './RegistrationFormPilot'

type Props = {
  selectedEvent?: string
  api: WindowClient
  client: RegistrationFormClient
  owner: string
  send: MemberTransportFetch
  checking?: boolean
  hasAuthenticator?: boolean
  reload: () => void
}

export function RegistrationWindows({ api, client, reload, selectedEvent, ...member }: Props) {
  const { locale } = useLocale()
  const w = windowMessages[locale]
  const t = registrationMessages[locale]
  const positioned = useRef('')
  const [editingEvent, setEditingEvent] = useState<string>()
  const [deskId, openDesk] = useState<string>()
  const [data, setData] = useState<RegistrationWindowMemberList>()
  const [failed, setFailed] = useState(false)
  const [generation, bump] = useState(0)
  const refresh = () => bump(n => n + 1)
  const [unresolved, setUnresolved] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => {
    const restore = (e: PageTransitionEvent) => { if (e.persisted) refresh() }
    const visible = () => { if (!document.hidden && unresolved.size) refresh() }
    window.addEventListener('pageshow',restore)
    document.addEventListener('visibilitychange',visible)
    return () => {
      window.removeEventListener('pageshow',restore)
      document.removeEventListener('visibilitychange',visible)
    }
  }, [unresolved])
  // The API stops accepting at closesAt. Show the final accepted second.
  const format = (value: string, closing = false) => new Date(Date.parse(value) - (closing ? 1 : 0)).toLocaleString(locale, { dateStyle: 'medium', timeStyle: closing ? 'medium' : 'short', timeZone: 'Asia/Taipei', hourCycle: 'h23' })
  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    api.query({}, controller.signal).then(result => {
      if (controller.signal.aborted) return
      const deadlines = result.rows.flatMap(row => row.phase === 'scheduled' ? [row.opensAt] : row.phase === 'open' ? [row.closesAt] : [])
      const wait = Math.min(...deadlines.map(value => Date.parse(value) - Date.now()))
      if (Number.isFinite(wait)) timer = window.setTimeout(refresh, Math.min(2147483647, Math.max(wait + 250, 5000)))
      // A read can beat the original submission. An empty response is not
      // evidence that the write failed. Only an actual matching receipt settles it.
      if (!document.hidden) setUnresolved(previous => {
        if (!previous.size) return previous
        const next = new Set(previous)
        for (const row of result.rows) if (row.receipt) next.delete(row.eventId + '/' + row.receipt.mode)
        return next.size === previous.size ? previous : next
      })
      setData(result)
      setFailed(false)
    }).catch(() => {
      if (!controller.signal.aborted) { setFailed(true); setData(undefined) }
    })
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [api, generation])
  useEffect(() => {
    if (!data) return
    function locate() {
      const assignment = data?.managed.find(row => window.location.hash === '#desk-' + row.eventId)
      if (assignment) {
        const id = 'desk-' + assignment.eventId
        if (positioned.current === id) return
        positioned.current = id
        openDesk(undefined)
        const desk = document.getElementById(id)
        desk?.scrollIntoView?.({ block: 'center' })
        desk?.focus({ preventScroll: true })
        return
      }
      const target = data?.rows.find(row => window.location.hash === '#event-' + row.eventId)
      if (!target) { positioned.current = ''; return }
      if (positioned.current === target.eventId) return
      positioned.current = target.eventId
      openDesk(undefined)
      if (selectedEvent === undefined) document.getElementById('event-' + target.eventId)?.scrollIntoView?.({ block: 'start' })
    }
    locate()
    window.addEventListener('hashchange', locate)
    return () => window.removeEventListener('hashchange', locate)
  }, [data, selectedEvent])
  if (failed) return <div role="alert">{t.failed} <Button onPress={refresh}>{w.retry}</Button></div>
  if (!data) return null
  const rows = selectedEvent === undefined ? data.rows : data.rows.filter(row => row.eventId === selectedEvent)
  return <div className="grid min-w-0 gap-4">
    {selectedEvent === undefined && data.managed.map(row => <div id={'desk-' + row.eventId} tabIndex={-1} key={row.eventId + row.eventVersion}>
      {deskId === row.eventId
        ? <Desk api={api} event={row} refresh={refresh} back={() => openDesk(undefined)} />
        : <Button variant="secondary" onPress={() => openDesk(row.eventId)}>{w.desk} · {row.title}</Button>}
    </div>)}
    {rows.map(row => <Card id={'event-' + row.eventId} key={row.eventId + row.eventVersion + row.mode} className="panel-card settings-card wrap-anywhere">
      <Card.Header><Card.Title>{row.title}</Card.Title></Card.Header>
      <Card.Content className="grid min-w-0 gap-3">
        <strong>{row.mode === 'trial' ? w.trial : w[row.phase]}</strong>
        <p>{w.time}<br />{format(row.opensAt)} – {format(row.closesAt, true)}</p>
        {row.mode === 'trial' && <p role="status">{w.trialHint}</p>}
        {row.layout.filter(block => block.Kind !== 'heading').map((block, i) => <p key={i}>{block.Text}</p>)}
        {row.mode !== 'trial' && <p>{w.family}</p>}
        {row.receipt?.mode === 'live' && row.phase !== 'paused' && row.mode !== 'trial' &&
          (row.receipt.state === 'pending' || row.receipt.state === 'confirmed') &&
          <>
            {'ticketFollowUp' in row && row.ticketFollowUp === true &&
              <AnnualTicket key={member.owner + row.receipt.entryId + row.receipt.entryVersion}
                {...member} eventId={row.eventId} entryId={row.receipt.entryId} />}
            {'dependentTicketSubjects' in row && Array.isArray(row.dependentTicketSubjects) &&
              row.dependentTicketSubjects.length <= 99 && new Set(row.dependentTicketSubjects).size === row.dependentTicketSubjects.length &&
              row.dependentTicketSubjects.map(subject => typeof subject === 'string' && subject && row.receipt &&
                <AnnualTicket key={member.owner + row.receipt.entryId + row.receipt.entryVersion + subject}
                  {...member} dependent={subject} eventId={row.eventId} entryId={row.receipt.entryId} />)}
          </>}
        {row.receipt ? <div role="status">
          <strong>{w[row.receipt.mode]} · {{ ...t, ...w }[row.receipt.state]}</strong>
          <p>{format(row.receipt.submittedAt)} · {t.entry} {row.receipt.entryId.slice(0, 8).toUpperCase()}</p>
          <Button variant="secondary" onPress={refresh}>{w.retry}</Button>
        </div> : unresolved.has(row.eventId + '/' + row.mode) ? <div role="alert">
          <p>{t.uncertain}</p>
          <Button variant="secondary" onPress={refresh}>{w.retry}</Button>
        </div> : row.form && row.mode !== 'none' && <RegistrationFormPilot {...member} editingEvent={editingEvent} setEditingEvent={setEditingEvent} selfService client={client} intake={false}
          paused={member.checking} scheduled={{ direct: selectedEvent === row.eventId, row, api, refresh: submitted => {
            if (submitted) setUnresolved(previous => new Set(previous).add(row.eventId + '/' + row.mode))
            if (!document.hidden) { refresh(); reload() }
          } }} />}
      </Card.Content>
    </Card>)}
    {!rows.length && <p>{t.closed}</p>}
  </div>
}

function Desk({ api, event, refresh, back }: { back: () => void; api: WindowClient; event: RegistrationWindowSummary; refresh: () => void }) {
  const { locale } = useLocale()
  const t = registrationMessages[locale]
  const w = windowMessages[locale]
  const [mode, select] = useState<RegistrationWindowMode | undefined>('live')
  const [page, setPage] = useState(1)
  const [list, setList] = useState<RegistrationWindowDesk>()
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision, bump] = useState(0)
  const { eventId, trialVersion } = event
  const size = 20
  useEffect(() => {
    if (!mode) return
    const controller = new AbortController()
    api.desk({ eventId, mode, page, size }, controller.signal).then(result => {
      if (!controller.signal.aborted) { setList(result); setFailed(false) }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [api, eventId, mode, page, revision])
  function load(next: RegistrationWindowMode | undefined, number = 1) {
    setList(undefined); setFailed(false); select(next); setPage(number); bump(n => n + 1)
  }
  async function change(row?: RegistrationWindowDeskRow, decision: 'approve' | 'reject' = 'approve') {
    if (!mode || busy || !window.confirm(row ? w[decision] + ' · ' + row.name + ' · ' + w[mode] : event.title + ' · ' + list?.total + ' · ' + w.warning)) return
    setBusy(true)
    try {
      if (row) await api.decide({ eventId, mode, entryId: row.entryId, entryVersion: row.entryVersion, decision })
      else if (mode === 'trial' && trialVersion) await api.reset({ eventId, eventVersion: trialVersion })
      load(mode, row ? page : 1)
      refresh()
    } catch { setFailed(true); setList(undefined) }
    finally { setBusy(false) }
  }
  return <Card className="panel-card settings-card wrap-anywhere">
    <Card.Header><Card.Title>{w.desk} · {event.title}</Card.Title></Card.Header>
    <Card.Content className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {(['live', 'trial'] as const).map(key => <Button key={key} variant={mode === key ? 'primary' : 'secondary'} isDisabled={busy}
          onPress={() => load(key)}>{w[key]} ({key === 'trial' ? event.trialCount : event.liveCount})</Button>)}
      </div>
      {failed && <p role="alert">{t.failed} <Button onPress={() => load(mode, page)}>{w.retry}</Button></p>}
      {mode && list && <>
        <strong>{w[mode]} · {list.total}</strong>
        {list.rows.map(row => <section key={row.entryId} className="grid gap-2 border-t pt-3">
          <strong>{row.name || row.userId.slice(0, 8)} · {{ ...t, ...w }[row.state]}</strong>
          {row.answers.map((a, i) => <p key={i}>{a.label} · {a.value}</p>)}
          {row.state === 'pending' && <div className="flex gap-2">
            <Button isDisabled={busy} onPress={() => void change(row)}>{w.approve}</Button>
            <Button variant="secondary" isDisabled={busy} onPress={() => void change(row, 'reject')}>{w.reject}</Button>
          </div>}
        </section>)}
        {page > 1 && <Button isDisabled={busy} onPress={() => load(mode, page - 1)}>{t.prev}</Button>}
        {page * size < list.total && <Button isDisabled={busy} onPress={() => load(mode, page + 1)}>{t.next}</Button>}
        {mode === 'trial' && trialVersion && list.total > 0 && <Button variant="secondary" isDisabled={busy} onPress={() => void change()}>{w.reset}</Button>}
        <Button variant="secondary" isDisabled={busy} onPress={back}>{t.back}</Button>
      </>}
    </Card.Content>
  </Card>
}
