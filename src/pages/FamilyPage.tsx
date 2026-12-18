import type { AccountFamilyClient, FamilyInput, FamilyKind, FamilyRequest } from '@hallelujahhomechurch/account-client'
import { Button, Card, Skeleton } from '@hallelujahhomechurch/ui'
import { useEffect, useRef, useState } from 'react'
import { FamilyLinks } from './FamilyLinks'
import { familyMessages } from '../i18n/family'
import { useLocale } from '../i18n/locale-context'

type Props = { client: AccountFamilyClient; links: boolean; review: boolean }

export function FamilyPage({ client, links, review }: Props) {
  const { locale } = useLocale()
  const t = familyMessages[locale]
  return <section className="account-document [&_button]:min-h-11! [&_button]:whitespace-normal! [&_button]:max-w-full" data-sentry-block data-sentry-mask>
    <div className="page-heading"><h1>{links ? t.members : t.title}</h1></div>
    {links && <FamilyLinks client={client} />}
    {review && <FamilyRequests client={client} showTitle={links} />}
  </section>
}

function FamilyRequests({ client, showTitle }: { client: AccountFamilyClient; showTitle: boolean }) {
  const { locale, messages } = useLocale()
  const t = familyMessages[locale]
  const [rows, setRows] = useState<FamilyRequest[]>()
  const [choice, setChoice] = useState<FamilyKind | FamilyRequest>()
  const [reference, setReference] = useState('')
  const [issue, setIssue] = useState<'unavailable' | 'unknown'>()
  const [refresh, setRefresh] = useState(0)
  const writing = useRef(false)
  const pending = useRef<{ input: FamilyInput; started: number } | undefined>(undefined)
  const valid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(reference) && reference !== '00000000-0000-0000-0000-000000000000'

  useEffect(() => {
    let active = true
    void client.listMyFamilyRequests().then(({ items }) => {
      if (active) setRows(items)
    }).catch(() => { if (active) setIssue('unavailable') })
    return () => { active = false }
  }, [client, refresh])

  function reset() {
    setChoice(undefined)
    setReference('')
  }

  async function submit() {
    if (!choice || !rows || writing.current || (choice === 'claim' && !valid)) return
    const input: FamilyInput = typeof choice !== 'string'
      ? { action: 'withdraw', requestId: choice.requestId }
      : choice === 'claim' ? { action: 'apply', requestId: crypto.randomUUID(), kind: choice, subjectId: reference } : { action: 'apply', requestId: crypto.randomUUID(), kind: choice }
    pending.current = { input, started: Date.now() }
    reset()
    await sendOriginal()
  }

  async function sendOriginal() {
    const attempt = pending.current
    if (writing.current || !attempt) return
    // The trial receipt expires after 72 hours. Only reconcile the current short session.
    if (Date.now() - attempt.started > 30 * 60_000 || Date.now() < attempt.started) {
      pending.current = undefined
      setIssue('unavailable')
      return
    }
    writing.current = true
    setIssue(undefined)
    setRows(undefined)
    try {
      await client.submitFamilyRequest(attempt.input)
      pending.current = undefined
      setRefresh(v => v + 1)
    } catch (error) {
      const status = (error as { status?: number } | null)?.status
      if (attempt.input.action === 'apply' && ![400, 401, 403, 404, 409, 410, 422].includes(status ?? 0)) {
        setIssue('unknown')
      } else {
        pending.current = undefined
        setIssue('unavailable')
      }
    } finally {
      writing.current = false
    }
  }

  return <Card className="panel-card settings-card wrap-anywhere">
      {showTitle && <Card.Header><Card.Title>{t.title}</Card.Title></Card.Header>}
      <Card.Content className="grid gap-3">
        <p>{t.intro}</p>
        {issue ? <><p role="alert">{t[issue]}</p>{issue === 'unknown'
          ? <Button onPress={() => void sendOriginal()}>{t.retryOriginal}</Button>
          : <Button onPress={() => { setIssue(undefined); setRefresh(v => v + 1) }}>{t.retry}</Button>}</>
          : !rows ? <Skeleton className="account-page-skeleton" label={messages.profile.loading} />
          : choice ? <>
            <h2>{typeof choice === 'string' ? t[choice] : t[choice.kind] + ' · ' + choice.requestId.slice(0, 8)}</h2>
            {choice === 'claim' && <label className="grid gap-2">{t.reference}
              <input className="rounded-lg border p-3" autoComplete="off" spellCheck={false} maxLength={36} value={reference} onChange={event => setReference(event.target.value.trim().toLowerCase())} />
            </label>}
            <div className="flex flex-wrap gap-3">
              <Button variant="secondary" onPress={reset}>{t.cancel}</Button>
              <Button isDisabled={choice === 'claim' && !valid} onPress={() => void submit()}>{typeof choice === 'string' ? t.confirm : t.withdraw}</Button>
            </div>
          </> : <>
            <div className="flex flex-wrap gap-3">{(['child', 'elder', 'claim'] as const).map(kind =>
              <Button key={kind} variant="secondary" onPress={() => setChoice(kind)}>{t[kind]}</Button>)}</div>
            {!rows.length && <p role="status">{t.empty}</p>}
            {rows.map(row => <div key={row.requestId} className="flex flex-wrap items-center gap-3">
              <strong>{t[row.kind]} · {row.requestId.slice(0, 8)}</strong><span>{t[row.state]}</span>
              {row.state === 'approved' && row.subjectId && row.kind !== 'claim' &&
                <span>{t.reference} · {row.subjectId.slice(0, 8).toUpperCase()}</span>}
              {row.state === 'pending' && <Button variant="secondary" onPress={() => setChoice(row)}>{t.withdraw}</Button>}
            </div>)}
          </>}
      </Card.Content>
    </Card>
}
