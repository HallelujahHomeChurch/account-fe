import { Input, Label, TextField } from '@hallelujahhomechurch/ui'
import { memberCardMessages } from '../i18n/member-cards'
import { useLocale } from '../i18n/locale-context'

type Props = {
  values: Record<string, string>
  enabled: boolean
  busy: boolean
  invalid: boolean
  change: (next: Record<string, string>) => void
}

export function PassportNameField({ values, enabled, busy, invalid, change }: Props) {
  const { locale } = useLocale()
  const t = memberCardMessages[locale]
  const family = values.passportFamilyName?.trim()
  const given = values.passportGivenName?.trim()
  return <div className="grid min-w-0 gap-1">
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      {(['passportFamilyName','passportGivenName'] as const).map(key =>
        <TextField key={key} name={key} value={values[key] ?? ''} autoComplete="off"
          isInvalid={invalid} isDisabled={busy} isReadOnly={!enabled}
          onChange={value => change({[key]: value, passportNameBlank: ''})}>
          <Label>{t[key]}</Label><Input />
        </TextField>)}
    </div>
    {enabled && !family && given && <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" checked={values.passportNameBlank === 'family'} disabled={busy}
        onChange={event => change({passportNameBlank: event.target.checked ? 'family' : ''})} />
      {t.passportConfirmBlank}
    </label>}
    {values.passportName && !family && !given && <p className="text-sm text-[var(--color-muted)]">{t.passportUnsplit}</p>}
    <p className="text-sm text-[var(--color-muted)]">{t.passportHint}</p>
    {invalid && <span role="alert" className="form-error">{t.passportNameError}</span>}
  </div>
}
