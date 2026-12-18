import type { FamilyLink, FamilyLinkInput } from '@hallelujahhomechurch/account-client'
import { Button, Card, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { familyMessages } from '../i18n/family'
import { familyLinkMessages } from '../i18n/family-links'
import { useLocale } from '../i18n/locale-context'
import type { AccountApi } from '../lib/api'
import { memberDeadline } from '../lib/member-deadline'

type View = { items: FamilyLink[]; invitation?: string; expired?: boolean }
type Issue = 'unavailable' | 'uncertain' | 'invalid'

function currentLinks({ items, invitation, expired }: View): View {
  const now = Date.now()
  const active = items.filter(item => !item.expiresAt || Date.parse(item.expiresAt) > now)
  return {
    items: active,
    invitation: active.some(item => item.state === 'invited') ? invitation : undefined,
    expired: expired || active.length !== items.length,
  }
}

export function FamilyLinks({ client }: { client: AccountApi['family'] }) {
  const { locale, messages } = useLocale()
  const t = familyLinkMessages[locale]
  const common = familyMessages[locale]
  const [view, setView] = useState<View>()
  const [issue, setIssue] = useState<Issue>()
  const [code, setCode] = useState<string>()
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
    setCode(undefined)
    try {
      const result = input && await memberDeadline(request.signal, signal => client.changeFamilyLink(input, signal))
      if (request.signal.aborted) return
      // Accept and withdrawal rotate IDs. Never infer the new list from the old one.
      const { items } = await memberDeadline(request.signal, signal => client.listFamilyLinks(signal))
      if (request.signal.aborted) return
      const invite = items.find(item => item.state === 'invited')
      if (items.some(item => item.state !== 'linked' && !item.expiresAt)) throw new Error()
      const invitation = input?.action === 'invite' && invite?.expiresAt && result?.expiresAt
        && invite.linkId === result.linkId && Date.parse(invite.expiresAt) === Date.parse(result.expiresAt)
        ? result.code : undefined
      setView(currentLinks({ items, invitation }))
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

  const invited = view?.items.some(item => item.state === 'invited')
  return <Card className="panel-card settings-card min-w-0 wrap-anywhere">
    <Card.Content className="grid min-w-0 gap-3">
      <h2 className="font-semibold" ref={heading} tabIndex={-1}>{t.title}</h2>
      {issue ? <>
        <p role="alert">{t[issue]}</p>
        <Button onPress={() => change()}>{common.retry}</Button>
      </> : !view ? <Skeleton className="account-page-skeleton" label={messages.profile.loading} /> : <>
        <p>{t.hint}</p>
        {view.items.some(item => item.state === 'linked') && <p>{t.leave}</p>}
        <div className="flex flex-wrap gap-2">
          {!invited && <Button onPress={() => change({ action: 'invite' })}>{t.invite}</Button>}
          {code === undefined && <Button variant="secondary" onPress={() => setCode('')}>{t.enter}</Button>}
          <Button variant="secondary" onPress={() => change()}>{t.refresh}</Button>
        </div>
        {code !== undefined && <>
          <TextField value={code} onChange={v => setCode(v.replace(/[ -]/g, '').toUpperCase())}>
            <Label>{t.code}</Label>
            <Input autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={40} />
          </TextField>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onPress={() => setCode(undefined)}>{common.cancel}</Button>
            <Button isDisabled={!/^[A-Z2-7]{20}$/.test(code)} onPress={() => change({ action: 'accept', code })}>{t.accept}</Button>
          </div>
        </>}
        <div role="status">
          {view.expired && <p>{t.expired}</p>}
          {view.invitation && <><p>{t.once}</p><code className="select-all wrap-anywhere text-lg">{view.invitation}</code></>}
        </div>
        {view.items.map(row => {
          const { linkId, state, expiresAt, autoJoin, mutualAutoJoin } = row
          const check = linkId.slice(-8).toUpperCase()
          const label = state === 'invited' ? t.invited : (row.displayName || t.member) + ' · ' + check
          return <section key={linkId} aria-label={label} className="grid min-w-0 gap-2 border-t border-[var(--color-line)] pt-3">
            <h3 className="font-semibold">{state === 'invited' ? t.invited : <>
              <bdi>{row.displayName || t.member}</bdi> · {state !== 'linked' && t.check + ' '}<code>{check}</code>
            </>}</h3>
            {state === 'linked' ? <p>{mutualAutoJoin ? t.mutual : autoJoin ? t.pending : t.off}</p>
              : state !== 'invited' && <p>{t[state]}</p>}
            {expiresAt && <p>{t.expires} · <time dateTime={expiresAt}>{new Date(expiresAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</time></p>}
            <div className="flex flex-wrap gap-2">
              {removing === linkId ? <>
                <Button variant="secondary" onPress={() => setRemoving(undefined)}>{common.cancel}</Button>
                <Button variant="danger" onPress={() => change({ action: 'remove', linkId })}>{t.removeConfirm}</Button>
              </> : <>
                {state === 'confirm' && <Button onPress={() => change({ action: 'confirm', linkId })}>{t.link}</Button>}
                {state === 'linked' && <Button variant="secondary" onPress={() => change({ action: autoJoin ? 'disable' : 'enable', linkId })}>
                  {autoJoin ? t.disable : t.enable}
                </Button>}
                <Button variant="ghost" onPress={() => state === 'linked' ? setRemoving(linkId) : change({ action: 'remove', linkId })}>
                  {state === 'linked' ? t.remove : t.cancel}
                </Button>
              </>}
            </div>
          </section>
        })}
      </>}
    </Card.Content>
  </Card>
}
