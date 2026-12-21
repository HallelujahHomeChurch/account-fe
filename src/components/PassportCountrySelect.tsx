import { passportCountries, passportCountryName, SearchableSelect, Select } from '@hallelujahhomechurch/ui'
import { useState } from 'react'
import { useLocale } from '../i18n/locale-context'
import { memberCardMessages } from '../i18n/member-cards'
import { memberDetailsMessages } from '../i18n/member-details'

export function PassportCountrySelect({label,value,disabled,onChange}: {
  label:string; value:string; disabled:boolean; onChange:(value:string)=>void
}) {
  const {locale} = useLocale()
  const t = memberCardMessages[locale]
  const m = memberDetailsMessages[locale]
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rows = passportCountries(locale)
  const displayName = passportCountryName(locale, value)
  // Preserve existing free-text values until a deliberate selection.
  const selected = rows.find(row => row.id === value)
  // Keep the closed form small on phones. The full list is needed only for search.
  const term = query.trim().normalize('NFKC').toLowerCase()
  const unset = {id:'unset',label:m.unspecified}
  const items = !open ? [selected ?? unset] : term
    ? rows.filter(row => row.search.includes(term)) : [unset, ...rows]
  return <>
    <div className="member-country-picker">
      {disabled ? (
        <Select isDisabled label={label} items={[]} placeholder={displayName || t.choose}/>
      ) : (
        <SearchableSelect onOpenChange={setOpen} label={label} items={items} selectedKey={selected?.id ?? null}
          selectedLabel={displayName || undefined} placeholder={t.choose}
          inputValue={query} onInputChange={setQuery} emptyText={m.noCountries} loadingText={m.loading}
          onSelectionChange={id => onChange(id === 'unset' ? '' : id)} />
      )}
    </div>
    {selected && locale !== 'en' && <span lang="en" className="text-sm text-[var(--color-muted)]">{selected.english}</span>}
  </>
}
