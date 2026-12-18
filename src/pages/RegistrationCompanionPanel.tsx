import { Button, Input, Label, TextField } from '@hallelujahhomechurch/ui'
import { useEffect, useRef, useState } from 'react'
import { useLocale } from '../i18n/locale-context'
import { companionMessages } from '../i18n/companions'
import { registrationMessages } from '../i18n/registrations'
import type { RegistrationCompanions } from '../lib/operations-api'
import { invitationCode, type CompanionAction } from '../lib/registration-companions'

type Props = {
  familyOnly?: boolean
  label: string
  group: RegistrationCompanions
  onChange: (action: CompanionAction) => void
  onClose: () => void
}

export function RegistrationCompanionPanel({ familyOnly, label, group, onChange, onClose }: Props) {
  const { locale } = useLocale()
  const t = companionMessages[locale]
  const back = registrationMessages[locale].back
  const [code, setCode] = useState('')
  const [leaving, setLeaving] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [leaving])
  return <div className="grid min-w-0 gap-3" data-sentry-block data-sentry-mask>
    <h3 ref={heading} tabIndex={-1} className="font-semibold">{t.title} · {label}</h3>
    {leaving ? <>
      <p role="alert">{group.automatic ? t.leaveAutomatic : t.warning}</p>
      <Button variant="secondary" onPress={() => setLeaving(false)}>{back}</Button>
      <Button onPress={() => onChange({ action: 'leave' })}>{t.confirm}</Button>
    </> : <>
      <p>{group.automatic ? t.automatic : familyOnly ? t.empty : t.hint}</p>
      {!group.joined ? familyOnly ? null : <>
        <TextField value={code} onChange={value => setCode(value.trim().toUpperCase())}>
          <Label>{t.code}</Label>
          <Input autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={16} />
        </TextField>
        <p role="status">{t.format}</p>
        <Button isDisabled={!invitationCode.test(code)} onPress={() => onChange({ action: 'join', code })}>{t.join}</Button>
      </> : <>
        {!group.rows.length && <p role="status">{t.empty}</p>}
        {!!group.rows.length && <p>{group.enabled ? t.advisory : t.disabled}</p>}
        {group.rows.map(row => <div key={row.personId} className="grid min-w-0 gap-2">
          {row.selected ? <>
            <strong>{row.label}</strong>
            <p role="status">{row.mutual ? t.mutual : t.waiting}</p>
            <Button variant="secondary" onPress={() => onChange({ action: 'clear' })}>{t.clear}</Button>
          </> : group.enabled ? <Button variant="secondary" onPress={() => onChange({ action: 'choose', personId: row.personId })}>
            {t.choose} · {row.label}
          </Button> : <strong>{row.label}</strong>}
        </div>)}
      </>}
      {!familyOnly && !group.automatic && (group.expiresAt ? <>
        {group.code && <><p>{t.once}</p><code className="select-all wrap-anywhere text-lg">{group.code}</code></>}
        <p>{t.expires} · <time dateTime={group.expiresAt}>{new Date(group.expiresAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</time></p>
        <Button variant="secondary" onPress={() => onChange({ action: 'revoke' })}>{t.revoke}</Button>
      </> : <Button variant="secondary" onPress={() => onChange({ action: 'invite' })}>{t.invite}</Button>)}
      {group.joined && <div className="flex flex-wrap gap-3">
        <Button variant="secondary" onPress={() => onChange({ action: 'query' })}>{t.refresh}</Button>
        <Button variant="secondary" onPress={() => setLeaving(true)}>{t.leave}</Button>
      </div>}
      <Button variant="secondary" onPress={onClose}>{back}</Button>
    </>}
  </div>
}
