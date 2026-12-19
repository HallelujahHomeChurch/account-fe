import { familyRelationships, isFamilyRelationship, type FamilyRelationship } from '@hallelujahhomechurch/account-client'
import { Input, Label, Select, TextField } from '@hallelujahhomechurch/ui'
import { useLocale } from '../i18n/locale-context'
import { reciprocalTerms, relationshipMessages } from '../i18n/family-relationship'

export function FamilyRelationshipField({value, onChange, invitedAs, disabled}: {
  value: string
  onChange: (value: string) => void
  invitedAs?: FamilyRelationship
  disabled?: boolean
}) {
  const {locale} = useLocale()
  const t = relationshipMessages[locale]
  const suggestions = reciprocalTerms(invitedAs)
  const options = [...new Set([...suggestions,...familyRelationships])]
  const custom = value.startsWith('other:')
  const invalid = custom && !isFamilyRelationship(value.trim())
  return <>
    <Select label={t.field} selectedKey={custom ? 'other' : value || 'unset'} isDisabled={disabled}
      items={[{id:'unset',label:t.unset}, ...options.map(id => ({id,label:t[id]})), {id:'other',label:t.other}]}
      onSelectionChange={key => onChange(key === 'other' ? 'other:' : key === 'unset' ? '' : String(key))} />
    {custom && <TextField isDisabled={disabled} value={value.slice(6)} isInvalid={invalid}
      onChange={text => onChange('other:' + text.trimStart())}>
      <Label>{t.custom}</Label><Input autoComplete="off" />
      {invalid && <span className="form-error">{t.invalid}</span>}
    </TextField>}
  </>
}
