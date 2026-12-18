import type { FamilyLink, FamilyLinkInput } from '@hallelujahhomechurch/account-client'
import { AlertDialog, Button, Card, Form, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { familyMessages } from '../i18n/family'
import { familyLinkMessages } from '../i18n/family-links'
import { useLocale } from '../i18n/locale-context'
import type { AccountApi } from '../lib/api'
import { memberDeadline } from '../lib/member-deadline'

type View = { items: FamilyLink[]; notice?: 'sent' | 'withdrawn'; expired?: boolean }
type Issue = 'unavailable' | 'uncertain' | 'invalid'

function currentLinks({ items, notice, expired }: View): View {
  const now = Date.now()
  const active = items.filter(item => !item.expiresAt || Date.parse(item.expiresAt) > now)
  return {
    items: active,
    notice,
    expired: expired || active.length !== items.length,
  }
}

export function FamilyLinks({ client }: { client: AccountApi['family'] }) {
  const { locale, messages } = useLocale()
  const t = familyLinkMessages[locale]
  const common = familyMessages[locale]
  const [view, setView] = useState<View>()
  const [issue, setIssue] = useState<Issue>()
  const [email, setEmail] = useState('')
  const [removing, setRemoving] = useState<string>()
  const active = useRef<AbortController | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const refresh = useCallback(async (input?: FamilyLinkInput) => {
    if (active.current) return
    const request = new AbortController()
    active.current = request
    setIssue(undefined)
    setView(undefined)
    setRemoving(undefined)
    setEmail('')
    try {
      if (input) await memberDeadline(request.signal, signal => client.changeFamilyLink(input, signal))
      if (request.signal.aborted) return
      // Accept and withdrawal rotate IDs. Never infer the new list from the old one.
      const { items } = await memberDeadline(request.signal, signal => client.listFamilyLinks(signal))
      if (request.signal.aborted) return
      if (items.some(item => item.state !== 'linked' && !item.expiresAt)) throw new Error()
      const notice = input?.action === 'invite_email' ? 'sent' : input?.action === 'withdraw_email' ? 'withdrawn' : undefined
      setView(currentLinks({ items, notice }))
    } catch (error) {
      if (request.signal.aborted) return
      const status = (error as { status?: number } | null)?.status
      setIssue(status === 409 ? 'invalid' : input ? 'uncertain' : 'unavailable')
    } finally {
      if (active.current === request) active.current = null
    }
  }, [client])

  useEffect(() => {
    void refresh()
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [refresh])

  useEffect(() => {
    const dates = view?.items.flatMap(item => item.expiresAt ? [Date.parse(item.expiresAt)] : [])
    if (!dates?.length) return
    const timeout = window.setTimeout(() => {
      setView(current => current && currentLinks(current))
    }, Math.min(...dates) - Date.now())
    return () => window.clearTimeout(timeout)
  }, [view])

  function change(input?: FamilyLinkInput) {
    heading.current?.focus()
    void refresh(input)
  }

  function renderLink(row: FamilyLink) {
    const { linkId, state, expiresAt } = row
    const duplicate = view?.items.filter(item => item.displayName === row.displayName).length ?? 0
    const suffix = duplicate > 1 ? ' · ' + linkId.slice(-8).toUpperCase() : ''
    const label = state === 'invited' ? t.invited : (row.displayName || t.member) + suffix
    return <section key={linkId} aria-label={label} className="grid min-w-0 gap-2 border-t border-[var(--color-line)] pt-3">
      <h3 className="font-semibold">{state === 'invited' ? t.invited : <>
        <bdi>{row.displayName || t.member}</bdi>{suffix}
      </>}</h3>
      {state !== 'invited' && <p>{t[state]}</p>}
      {expiresAt && <p>{t.expires} · <time dateTime={expiresAt}>{new Date(expiresAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</time></p>}
      <div className="flex flex-wrap gap-2">
        {removing === linkId ? <>
          <Button variant="secondary" onPress={() => setRemoving(undefined)}>{common.cancel}</Button>
          <Button variant="danger" onPress={() => change({ action: 'remove', linkId })}>{t.removeConfirm}</Button>
        </> : <>
          {state === 'confirm' && <Button onPress={() => change({ action: 'confirm', linkId })}>{t.link}</Button>}
          <Button variant="ghost" onPress={() => state === 'linked' ? setRemoving(linkId) : change({ action: 'remove', linkId })}>
            {state === 'linked' ? t.remove : state === 'confirm' ? t.decline : t.cancel}
          </Button>
        </>}
      </div>
    </section>
  }

  return <Card className="panel-card settings-card min-w-0 wrap-anywhere">
    <Card.Content className="grid min-w-0 gap-3">
      <h2 className="font-semibold" ref={heading} tabIndex={-1}>{t.title}</h2>
      {issue ? <>
        <p role="alert">{t[issue]}</p>
        <Button onPress={() => change()}>{common.retry}</Button>
      </> : !view ? <Skeleton className="account-page-skeleton" label={messages.profile.loading} /> : <>
        <p>{t.hint}</p>
        {view.items.filter(row => row.state === 'confirm').map(renderLink)}
        <Form className="grid gap-3" autoComplete="off" onSubmit={event => {
          event.preventDefault()
          if (email.trim()) change({ action: 'invite_email', email: email.trim() })
        }}>
          <TextField type="email" isRequired value={email} onChange={setEmail}>
            <Label>{t.email}</Label>
            <Input autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={254} />
          </TextField>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" isDisabled={!email.trim()}>{t.invite}</Button>
            <Button variant="secondary" onPress={() => change()}>{t.refresh}</Button>
          </div>
        </Form>
        <div role="status">
          {view.notice && <p>{t[view.notice]}</p>}
          {view.expired && <p>{t.expired}</p>}
        </div>
        {view.items.filter(row => row.state !== 'confirm').map(renderLink)}
        <AlertDialog title={t.withdraw} description={t.withdrawHint} confirmLabel={t.withdraw}
          closeLabel={messages.security.cancel} cancelLabel={messages.security.cancel}
          trigger={<Button variant="ghost">{t.withdraw}</Button>}
          onConfirm={() => change({action:'withdraw_email'})} />
      </>}
    </Card.Content>
  </Card>
}
