import { FamilyInbox, familyReadBlocked, watchFamilyReads } from '../lib/family-inbox'
import { FamilyRelationshipField } from '../components/FamilyRelationshipField'
import { relationshipLabel, relationshipMessages } from '../i18n/family-relationship'
import { isFamilyRelationship, type FamilyRelationship, type FamilyLink, type FamilyLinkInput, type FamilyMatch } from '@hallelujahhomechurch/account-client'
import { AlertDialog, Avatar, Button, Card, Dialog, Form, Input, Label, Skeleton, Switch, TextField } from '@hallelujahhomechurch/ui'
import { Check, ChevronRight, Plus, UsersRound } from 'lucide-react'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { familyMessages } from '../i18n/family'
import { familyLabel, familyLinkMessages } from '../i18n/family-links'
import { useLocale } from '../i18n/locale-context'
import type { AccountApi } from '../lib/api'
import { memberDeadline } from '../lib/member-deadline'
import type { FamilyContacts } from '../lib/member-details'

type View = { discoverable?: boolean; items: FamilyLink[]; notice?: 'sent' | 'withdrawn' | 'shareSaved' | 'invalid' | 'choiceExpired'; expired?: boolean }
type Issue = 'unavailable' | 'uncertain' | 'invalid' | 'choiceExpired'
type Change = FamilyLinkInput | { action: 'share'; linkId: string; sharing: boolean }
type Props = {
  client: AccountApi['family']
  contacts?: FamilyContacts
  hidden?: boolean
  onMutation?: () => void
  onPendingChange?: (count: number) => void
}

function currentLinks({ items, discoverable, notice, expired }: View): View {
  const now = Date.now()
  const active = items.filter(item => !item.expiresAt || Date.parse(item.expiresAt) > now)
  return {
    items: [...new Map(active.map(item => [item.linkId, item])).values()], discoverable,
    notice,
    expired: expired || active.length !== items.length,
  }
}

export function FamilyLinks({ client, contacts, hidden, onPendingChange, onMutation }: Props) {
  const { locale, messages } = useLocale()
  const t = familyLinkMessages[locale]
  const common = familyMessages[locale]
  const [view, setView] = useState<View>()
  const [issue, setIssue] = useState<Issue>()
  const active = useRef<AbortController | null>(null)
  const inbox = useContext(FamilyInbox)
  const { report, setReader, interval = 15_000 } = inbox ?? {}
  const background = useRef<AbortController | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const accepting = useRef<string | null>(null)
  const restoreFocus = useRef(false)

  const denied = useCallback(() => {
    setView(undefined)
    setIssue('unavailable')
    report?.()
    onPendingChange?.(0)
  }, [report, onPendingChange])

  const read = useCallback(async (change?: Pick<View, 'notice'>) => {
    if (active.current || background.current || document.hidden) return
    const request = new AbortController()
    background.current = request
    try {
      const result = await memberDeadline(request.signal, signal => client.listFamilyLinks(signal))
      if (request.signal.aborted || (!change && familyReadBlocked())) return
      if (result.items.some(row => row.state !== 'linked' && !row.expiresAt)) throw new Error()
      setView(currentLinks({...result, ...change}))
      setIssue(undefined)
    } catch (error) {
      if (request.signal.aborted) return
      const status = (error as {status?:number} | null)?.status
      if (status === 401 || status === 403) denied()
      else setIssue(previous => previous ?? (change ? 'uncertain' : 'unavailable'))
    } finally {
      if (background.current === request) background.current = null
    }
  }, [client, denied])

  useEffect(() => {
    const sync = () => void read()
    setReader?.(() => sync)
    const stop = watchFamilyReads(sync, () => {
      background.current?.abort()
      background.current = null
    }, interval)
    return () => {
      stop()
      setReader?.(undefined)
      active.current?.abort()
      active.current = null
    }
  }, [read, setReader, interval])

  useEffect(() => {
    if (!view) return
    report?.(view.items)
    if (!report) onPendingChange?.(view.items.filter(row => row.state === 'confirm').length)
  }, [view, onPendingChange, report])

  const count = inbox?.count
  useEffect(() => {
    if (count !== undefined) onPendingChange?.(count)
  }, [count, onPendingChange])

  // Only a user action can enter the write path. Recovery always reads the list.
  async function refresh(input?: Change) {
    if (active.current) return
    if (!input) return read()
    background.current?.abort()
    background.current = null
    const request = new AbortController()
    active.current = request
    setIssue(undefined)
    setView(undefined)
    let notice: View['notice']
    try {
      if (input.action === 'share') {
        if (!contacts) throw new Error()
        await memberDeadline(request.signal, signal => contacts.set(input.linkId, input.sharing, signal))
        // Revocation may rotate the link ID. Never reuse the previous permissions.
        await memberDeadline(request.signal, signal => contacts.list(signal))
        notice = 'shareSaved'
      } else {
        await memberDeadline(request.signal, signal => client.changeFamilyLink(input, signal))
        if (input.action === 'invite_email' || input.action === 'invite_choice') notice = 'sent'
        if (input.action === 'withdraw_sent') notice = 'withdrawn'
      }
    } catch (error) {
      if (request.signal.aborted) return
      const status = (error as {status?:number} | null)?.status
      if (status === 401 || status === 403) { denied(); return }
      if (status !== 409) { setIssue('uncertain'); return }
      notice = input.action === 'invite_choice' ? 'choiceExpired' : 'invalid'
      setIssue(notice)
    } finally {
      if (!request.signal.aborted) onMutation?.()
      if (active.current === request) active.current = null
    }
    if (!request.signal.aborted) await read({notice})
  }

  useEffect(() => {
    // The trigger disappears on refresh or expiry. Wait until the shared
    // dialog releases its focus trap, without moving focus out of other cards.
    if (!restoreFocus.current) return
    const frame = requestAnimationFrame(() => {
      restoreFocus.current = false
      if (document.activeElement === document.body) heading.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [view, issue])

  useEffect(() => {
    const dates = view?.items.flatMap(item => item.expiresAt ? [Date.parse(item.expiresAt)] : [])
    if (!dates?.length) return
    const timeout = window.setTimeout(() => {
      const focused = document.activeElement?.closest('[data-expires]')?.getAttribute('data-expires')
      if ([focused, accepting.current].some(expiry => expiry && Date.parse(expiry) <= Date.now())) {
        restoreFocus.current = true
        accepting.current = null
      }
      setView(current => current && currentLinks(current))
    }, Math.min(...dates) - Date.now())
    return () => window.clearTimeout(timeout)
  }, [view])

  function change(input?: Change) {
    restoreFocus.current = true
    accepting.current = null
    void refresh(input)
  }

  // A WebKit option click in the portalled Select can look like an outside
  // click. Keep all three dialogs open until explicit cancel or submission.
  function renderLink(row: FamilyLink) {
    const { linkId, state, expiresAt } = row
    const label = state === 'invited' ? t.invited : familyLabel(row, view?.items ?? [], t.member)
    return <section key={linkId} aria-label={label} data-expires={expiresAt} data-state={state} className="member-family-item">
      <div className="flex min-w-0 flex-auto items-center gap-2">
        <Avatar size="sm" name={row.displayName || '?'} className="bg-[var(--color-primary-soft)]! text-[var(--color-primary-solid)]!" />
        <div className="min-w-0">
          <h3 className="font-semibold flex flex-wrap items-center gap-2"><bdi>{label}</bdi>
            {row.relationship && <bdi className="text-sm font-normal text-[var(--color-muted)]">{relationshipLabel(locale,row.relationship)}</bdi>}
          </h3>
          {state === 'confirm' && <p className="text-sm">{contacts ? t.incoming : t.confirm}</p>}
          {row.maskedEmail && row.maskedEmail !== row.displayName && <p className="text-sm"><bdi>{row.maskedEmail}</bdi></p>}
          {state === 'waiting' && <p>{t.waiting}</p>}
          {expiresAt && <p className="text-sm text-[var(--color-muted)]">{t.expires} · <time dateTime={expiresAt}>{new Date(expiresAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</time></p>}
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
        {state === 'linked' ? <>
          <span className="inline-flex items-center gap-1 text-sm text-[var(--color-success)]"><Check size={16} aria-hidden />{t.linked}</span>
          <Dialog isDismissable={false} title={t.manage} closeLabel={messages.security.cancel}
            trigger={<Button variant="ghost">{t.manage}<ChevronRight size={16} aria-hidden /></Button>}>
            <ManageContact autoJoin={row.autoJoin} relationship={row.relationship} contacts={contacts} linkId={linkId} label={label} change={change}/>
          </Dialog>
        </> : <>
          {row.outgoing ? <AlertDialog title={t.withdraw} description={t.withdrawHint + ' · ' + label}
            confirmLabel={t.withdraw} closeLabel={messages.security.cancel} cancelLabel={messages.security.cancel}
            trigger={<Button variant="ghost">{t.withdraw}</Button>}
            onConfirm={() => change({action:'withdraw_sent',linkId})}/> :
          <Button variant="ghost" onPress={() => change({ action: state === 'confirm' ? 'decline' : 'remove', linkId })}>
            {state === 'confirm' ? t.decline : t.cancel}
          </Button>}
          {state === 'confirm' && <Dialog isDismissable={false} title={t.link} closeLabel={messages.security.cancel}
                onOpenChange={open => { accepting.current = open ? expiresAt ?? null : null }}
                trigger={<Button>{t.accept}</Button>}>
                <LinkForm confirm={{linkId,label,invitedAs:row.invitedAs}} canShare={!!contacts} change={change}/>
              </Dialog>}
        </>}
      </div>
    </section>
  }

  return <Card hidden={hidden} aria-busy={!view && !issue} id="family" tabIndex={-1} data-sentry-block data-sentry-mask className="panel-card settings-card member-tab-panel min-w-0 wrap-anywhere">
    <Card.Header>
      <div className="member-card-header-row">
        <h2 className="member-card-title" ref={heading} tabIndex={-1}>
          <UsersRound size={20} aria-hidden />{contacts ? common.members : t.title}
        </h2>
        {view && <Dialog isDismissable={false} title={t.invite} closeLabel={messages.security.cancel}
          trigger={<Button variant="secondary"><Plus size={16} aria-hidden />{t.invite}</Button>}>
          <LinkForm canShare={!!contacts} change={change} client={view.discoverable === undefined ? undefined : client} />
        </Dialog>}
      </div>
    </Card.Header>
    <Card.Content className="grid min-w-0 gap-4">
      {issue && !view ? <div role="alert" className="member-callout member-callout--danger">
        <p className="m-0">{t[issue]}</p>
        <div><Button onPress={() => change()}>{common.retry}</Button></div>
      </div> : !view ? <Skeleton className="account-page-skeleton" label={messages.profile.loading} /> : <>
        <p className="m-0 text-sm text-[var(--color-muted)]">{t.hint}</p>
        <div role="status" className="empty:hidden grid gap-2">
          {issue && <p className="member-callout member-callout--danger m-0">{t[issue]} <Button variant="ghost" onPress={() => change()}>{common.retry}</Button></p>}
          {view.notice && <p className="member-callout member-callout--success m-0">{t[view.notice]}</p>}
          {view.expired && <p className="member-callout member-callout--warning m-0">{t.expired}</p>}
        </div>
        {!view.items.length && <p className="m-0 text-sm text-[var(--color-muted)]">{t.noFamily}</p>}
        {(['received','relatives','outgoing'] as const).map(group=>{
          const rows = view.items.filter(row=>(row.state==='confirm' ? 'received' : row.state==='linked' ? 'relatives' : 'outgoing')===group)
          return rows.length > 0 && <div key={group} className="member-split-row">
            <div className="member-split-aside">
              <h3>{t[group]} · {rows.length}</h3>
            </div>
            <div className="member-split-body">
              {rows.map(renderLink)}
            </div>
          </div>
        })}
      </>}
    </Card.Content>
  </Card>
}

type LinkAction = { change: (input: Change) => void }

function LinkForm({ confirm, canShare, change, client }: LinkAction & {
  client?: Props['client']
  confirm?: {linkId: string; label: string; invitedAs?: FamilyRelationship}
  canShare: boolean
}) {
  const { locale } = useLocale()
  const t = familyLinkMessages[locale]
  const terms = relationshipMessages[locale]
  const [term,setTerm] = useState<string>(confirm?.invitedAs === 'spouse' ? 'spouse' : '')
  const relationship = term.trim()
  const [email, setEmail] = useState('')
  const [choice, setChoice] = useState<FamilyMatch>()
  const [matches, setMatches] = useState<FamilyMatch[] | 'failed'>()
  const query = email.trim()
  const lookup = !!client && !choice && [...query].length >= 2 && [...query].length <= 254
  useEffect(() => {
    if (!lookup || !client) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void memberDeadline(controller.signal, signal => client.searchFamily(query, signal)).then(
        rows => { if (!controller.signal.aborted) setMatches(rows) },
        () => { if (!controller.signal.aborted) setMatches('failed') },
      )
    }, 350)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [client, lookup, query, email])
  function target(value: string, selected?: FamilyMatch) {
    if (email.trim()) setTerm('')
    setEmail(value)
    setChoice(selected)
    setMatches(undefined)
    setShare(false)
  }
  const [share, setShare] = useState(false)
  return <Form data-sentry-mask data-sentry-block className="grid gap-4 wrap-anywhere" autoComplete="off" onSubmit={event => {
    event.preventDefault()
    if (relationship && !isFamilyRelationship(relationship)) return
    const consent = {...(canShare && share && {shareContact:true}), ...(isFamilyRelationship(relationship) && {relationship})}
    if (confirm) change({ action: 'confirm', linkId: confirm.linkId, ...consent })
    else if (choice) change({action:'invite_choice',token:choice.token,...consent})
    else if (query.includes('@')) change({ action: 'invite_email', email: email.trim(), ...consent })
  }}>
    {confirm ? <>
      <strong><bdi>{confirm.label}</bdi></strong>
      {confirm.invitedAs && <p>{terms.invited} <bdi className="font-semibold">{relationshipLabel(locale,confirm.invitedAs)}</bdi></p>}
      <p>{t.confirm}</p>
      <p>{t.hint}</p>
    </> : <>
      <p>{t.inviteHint}</p>
      <TextField type={choice || !query.includes('@') ? 'text' : 'email'} isRequired value={email} onChange={value => target(value)}>
        <Label>{t.email}</Label>
        <Input autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={254} />
      </TextField>
      {client && !choice && <p className="text-sm text-[var(--color-muted)]" role="status">
        {lookup && matches === 'failed' ? t.searchFailed : lookup && matches?.length === 0 ? t.noMatch : t.searchHint}
      </p>}
      {lookup && Array.isArray(matches) && matches.length > 0 && <ul aria-label={t.email} className="grid gap-1">
        {matches.map(row => <li key={row.token}>
          <Button variant="secondary" className="w-full min-h-11 justify-between whitespace-normal"
            onPress={() => target(row.nickname+' · '+row.maskedEmail,row)}>
            <bdi>{row.nickname}</bdi><bdi>{row.maskedEmail}</bdi>
          </Button>
        </li>)}
      </ul>}
    </>}
    <FamilyRelationshipField value={term} onChange={setTerm} invitedAs={confirm?.invitedAs}/>
    {!confirm && term && <p className="text-sm">{terms.visible}</p>}
    {canShare && <Switch label={t.share} description={t.shareHint} isSelected={share} onChange={setShare}/>}
    <Button type="submit" className="justify-self-end" isDisabled={(!confirm && !choice && (!query.includes('@') || query.includes('***@'))) || (!!relationship && !isFamilyRelationship(relationship))}>{confirm ? t.confirmLink : t.send}</Button>
  </Form>
}

function Unlink({ linkId, change }: LinkAction & {linkId: string}) {
  const { locale, messages } = useLocale()
  const t = familyLinkMessages[locale]
  return <AlertDialog title={t.remove} description={t.unlinkHint} confirmLabel={t.removeConfirm}
    closeLabel={messages.security.cancel} cancelLabel={messages.security.cancel}
    trigger={<Button variant="ghost">{t.remove}</Button>}
    onConfirm={() => change({ action: 'remove', linkId })}/>
}

function ManageContact({ autoJoin, contacts, linkId, label, change, relationship }: LinkAction & {
  autoJoin: boolean
  relationship?: FamilyRelationship
  contacts?: FamilyContacts
  linkId: string
  label: string
}) {
  const { locale, messages } = useLocale()
  const t = familyLinkMessages[locale]
  const [term,setTerm] = useState<string>(relationship ?? '')
  const changed = (relationship ?? '') !== term.trim()
  const [original, setOriginal] = useState<boolean | 'failed'>()
  const [sharing, setSharing] = useState(false)
  useEffect(() => {
    const request = new AbortController()
    if (!contacts) return
    void memberDeadline(request.signal, signal => contacts.list(signal)).then(items => {
      if (request.signal.aborted) return
      const row = items.find(item => item.linkId === linkId)
      if (!row) throw new Error()
      setOriginal(row.sharing)
      setSharing(row.sharing)
    }).catch(() => {
      if (!request.signal.aborted) setOriginal('failed')
    })
    return () => request.abort()
  }, [contacts, linkId])
  return <div data-sentry-mask data-sentry-block className="grid gap-4 wrap-anywhere">
    <strong><bdi>{label}</bdi></strong>
    <FamilyRelationshipField value={term} onChange={setTerm} disabled={typeof original === 'boolean' && sharing !== original} />
    {changed && <Button variant="secondary" isDisabled={!!term && !isFamilyRelationship(term.trim())} onPress={() => {
      const next = term.trim()
      if (next === '' || isFamilyRelationship(next)) change({action:'relationship',linkId,relationship:next === '' ? 'unset' : next})
    }}>{relationshipMessages[locale].save}</Button>}
    <Switch label={t.autoJoin} isSelected={autoJoin} isDisabled={changed || (typeof original==='boolean' && sharing!==original)}
      onChange={next=>change({action:next?'enable':'disable',linkId})}/>
    {contacts && (original === undefined ? <Skeleton label={messages.profile.loading}/>
      : original === 'failed' ? <p role="alert">{t.shareError}</p>
      : <Switch label={t.share} description={t.shareHint} isSelected={sharing} isDisabled={changed} onChange={setSharing}/>)}
    <p className="text-sm text-[var(--color-muted)]">{t.eventScope}</p>
    <div className="flex flex-wrap justify-between gap-2">
      <Unlink linkId={linkId} change={change}/>
      {typeof original === 'boolean' && <Button isDisabled={original === sharing}
        onPress={() => change({ action:'share', linkId, sharing })}>{t.saveShare}</Button>}
    </div>
  </div>
}
