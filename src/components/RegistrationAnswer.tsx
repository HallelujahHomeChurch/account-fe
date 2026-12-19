import { Link, useInRouterContext } from 'react-router-dom'
import { isRegistrationUuid } from '../lib/registration-companions'
import { Input, Label, Select, TextField } from '@hallelujahhomechurch/ui'
import { useLocale } from '../i18n/locale-context'
import { registrationMemberMessages } from '../i18n/registration-member'
import { registrationField, type RegistrationField } from '../lib/registration-member'
import { formMessages } from '../i18n/registration-form'
import type { FormField } from '../lib/registration-form'

type Props = {
  registrationEvent?: string
  field: FormField
  scope: string
  available?: readonly RegistrationField[]
  memberValues?: Partial<Record<RegistrationField, string>>
  reviewing: boolean
  disabled: boolean
  invalid: boolean
  change: (values: string[]) => void
}

export function RegistrationAnswer({ registrationEvent, field, scope, available, memberValues, reviewing, disabled, invalid, change }: Props) {
  const routed = useInRouterContext()
  const { locale } = useLocale()
  const t = formMessages[locale]
  const { question: q, values } = field
  const label = q.Label + ' · ' + (q.Required ? t.required : t.optional)
  const text = (value: string) => change(value ? [value] : [])
  const options = q.Options ?? []
  const value = values[0] ?? ''
  function control() {
    if (q.Kind === 'member') {
      const m = registrationMemberMessages[locale]
      if (!available || !registrationField(q.Field)) return <><strong>{label}</strong><p>{t.profile}</p></>
      const ready = available.includes(q.Field)
      return <>
        <strong>{label}</strong>
        <p role={invalid ? 'alert' : undefined}>{m[q.Field]} · {ready ? memberValues?.[q.Field] ?? m.ready : m.missing}</p>
        {!ready && (routed && isRegistrationUuid(registrationEvent)
          ? <Link className="underline" to="/profile/member-details" state={{ registrationEvent }}>{m.complete}</Link>
          : <a className="underline" href="/profile/member-details">{m.complete}</a>)}
      </>
    }
    if (reviewing) return <dl><dt className="font-semibold">{label}</dt>
      <dd className="whitespace-pre-wrap">{values.map(v => options.find(o => o.ID === v)?.Label ?? v).join(' / ') || t.none}</dd></dl>
    if (q.Kind === 'single' || q.Kind === 'multi') return (
      <fieldset disabled={disabled}>
        <legend className="font-semibold">{label}</legend>
        {options.map(({ ID, Label }) => <label key={ID} className="flex min-h-11 items-center gap-2">
          <input type={q.Kind === 'multi' ? 'checkbox' : 'radio'} name={field.key} checked={values.includes(ID)}
            onChange={e => change(q.Kind === 'single' ? [ID] : e.target.checked ? [...values, ID] : values.filter(v => v !== ID))} />
          {Label}
        </label>)}
        {q.Kind === 'single' && !q.Required && <label className="flex min-h-11 items-center gap-2">
          <input type="radio" name={field.key} checked={!value} onChange={() => change([])} />{t.none}
        </label>}
      </fieldset>
    )
    if (q.Kind === 'dropdown') return <Select label={label} placeholder={t.select} selectedKey={value}
      isDisabled={disabled} onSelectionChange={v => text(v === 'blank' ? '' : v)}
      items={[...(q.Required ? [] : [{ id: 'blank', label: t.none }]), ...options.map(o => ({ id: o.ID, label: o.Label }))]} />
    if (q.Kind === 'long') return <label className="grid gap-2">{label}
      <textarea rows={4} autoComplete="off" disabled={disabled} value={value} onChange={e => text(e.target.value)}
        className="w-full rounded-lg border border-[var(--color-line)] p-3" />
    </label>
    return <TextField isInvalid={invalid} isDisabled={disabled} value={value} onChange={text}>
      <Label>{label}</Label>
      <Input autoComplete="off" type={q.Kind === 'date' ? 'date' : 'text'} inputMode={q.Kind === 'number' ? 'decimal' : undefined} />
    </TextField>
  }
  return <div className="grid min-w-0 gap-1" tabIndex={-1} id={'answer-' + field.key}>
    <span className="text-sm font-semibold">{scope}</span>
    {control()}
    {invalid && q.Kind !== 'member' && <p className="form-error" role="alert">{t.invalid}</p>}
  </div>
}
