import { Button, Input, Label, TextField } from '@hallelujahhomechurch/ui'
import { memberCardMessages } from '../i18n/member-cards'
import { useLocale } from '../i18n/locale-context'
import { needsNameReview, passportNameOf } from '../lib/passport-name'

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
  const name = passportNameOf(values)
  const edit = (passportName: string) => change({passportName, passportFamilyName: '', passportGivenName: ''})
  return <div className="grid min-w-0 gap-1">
    <TextField name="passportName" autoComplete="off" value={name}
      isInvalid={invalid} isDisabled={busy} isReadOnly={!enabled} onChange={edit}>
      <Label>{t.passportName}</Label><Input />
    </TextField>
    <p className="text-sm text-[var(--color-muted)]">{t.passportHint}</p>
    {enabled && needsNameReview(values) &&
      <Button variant="secondary" isDisabled={busy} onPress={() => edit(name)}>{t.confirmPassportName}</Button>}
    {invalid && <span role="alert" className="form-error">{t.help}</span>}
  </div>
}
