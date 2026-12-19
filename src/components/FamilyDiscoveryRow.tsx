import { Button, Skeleton, Switch } from '@hallelujahhomechurch/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AccountApi } from '../lib/api'
import { memberDeadline } from '../lib/member-deadline'
import { familyLinkMessages } from '../i18n/family-links'
import { familyMessages } from '../i18n/family'
import { useLocale } from '../i18n/locale-context'

export function FamilyDiscoveryRow({client}: {client: AccountApi['family']}) {
  const {locale} = useLocale()
  const t = familyLinkMessages[locale]
  const active = useRef<AbortController | null>(null)
  const [enabled, setEnabled] = useState<boolean>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<'needNickname'|'unavailable'|'uncertain'>()
  const refresh = useCallback(async (value?: boolean) => {
    if (active.current) return
    const request = new AbortController()
    active.current = request
    setBusy(true)
    setError(undefined)
    try {
      if (value !== undefined) {
        await memberDeadline(request.signal, signal =>
          client.changeFamilyLink({action:'discoverability', discoverable:value}, signal))
      }
      const {discoverable} = await memberDeadline(request.signal, signal => client.listFamilyLinks(signal))
      if (discoverable === undefined || (value !== undefined && discoverable !== value)) throw new Error()
      if (!request.signal.aborted) setEnabled(discoverable)
    } catch (e) {
      if (!request.signal.aborted) {
        setEnabled(undefined)
        setError(value && (e as {status?: number})?.status === 403 ? 'needNickname' :
          value === undefined ? 'unavailable' : 'uncertain')
      }
    } finally {
      if (active.current === request) {
        active.current = null
        setBusy(false)
      }
    }
  }, [client])
  useEffect(() => {
    void refresh()
    return () => { active.current?.abort(); active.current = null }
  }, [refresh])
  return <div className="settings-row newsletter-preference-row" aria-busy={busy}>
    {error ? <><p role="alert">{t.discover} · {t[error]}</p>
      <Button variant="secondary" onPress={() => void refresh()}>{familyMessages[locale].retry}</Button></>
      : enabled === undefined ? <Skeleton className="settings-list-skeleton" label={t.discover}/>
      : <div className="newsletter-preference-control"><Switch className="settings-row-switch"
          label={t.discover} description={t.privacy} isSelected={enabled} isDisabled={busy}
          onChange={value => void refresh(value)}/></div>}
  </div>
}
