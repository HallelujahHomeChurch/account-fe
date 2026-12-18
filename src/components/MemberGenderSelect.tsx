import { Select } from '@hallelujahhomechurch/ui'
import { useLocale } from '../i18n/locale-context'
import { memberDetailsMessages } from '../i18n/member-details'

type Gender = 'male' | 'female' | null

export function MemberGenderSelect({ value, isDisabled, onChange }: {
  value: string | null
  isDisabled: boolean
  onChange: (value: Gender) => void
}) {
  const { locale } = useLocale()
  const t = memberDetailsMessages[locale]
  // Keep legacy codes in the original draft until the member explicitly edits this field.
  return <Select label={t.gender} isDisabled={isDisabled}
    items={[
      {id: 'unspecified', label: t.unspecified},
      {id: 'male', label: t.male},
      {id: 'female', label: t.female},
    ]}
    placeholder={t.unspecified}
    selectedKey={value === null ? 'unspecified' : value === 'male' || value === 'female' ? value : ''}
    onSelectionChange={key => {
      if (key === 'male' || key === 'female') onChange(key)
      if (key === 'unspecified') onChange(null)
    }}
  />
}
