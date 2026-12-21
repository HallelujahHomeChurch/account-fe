import { alpha2ToAlpha3 } from 'i18n-iso-countries'
import { SearchableSelect, Select } from '@hallelujahhomechurch/ui'
import { useMemo, useState } from 'react'
import { useLocale } from '../i18n/locale-context'
import { memberCardMessages } from '../i18n/member-cards'
import { memberDetailsMessages } from '../i18n/member-details'

// ISO 3166-1 alpha-2. A passport country is not a telephone calling region.
const regions = ('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
  'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ ' +
  'TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ')

export function PassportCountrySelect({label,value,disabled,onChange}: {
  label:string; value:string; disabled:boolean; onChange:(value:string)=>void
}) {
  const {locale} = useLocale()
  const t = memberCardMessages[locale]
  const m = memberDetailsMessages[locale]
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rows = useMemo(() => {
    const local = new Intl.DisplayNames([locale], {type:'region'})
    const english = new Intl.DisplayNames(['en'], {type:'region'})
    return regions.map(id => {
      const label = id === 'TW' ? t.taiwan : local.of(id) ?? id
      const aliases = id === 'TW' ? '台灣 臺灣 台湾 中華民國 Taiwan' : ''
      return {id, label, english: id === 'TW' ? memberCardMessages.en.taiwan : english.of(id), search: [id,alpha2ToAlpha3(id),label,english.of(id),aliases].join(' ').normalize('NFKC').toLowerCase()}
    }).sort((a,b) => a.label.localeCompare(b.label,locale))
  }, [locale,t.taiwan])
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
        <Select isDisabled label={label} items={[]} placeholder={selected?.label || value || t.choose}/>
      ) : (
        <SearchableSelect onOpenChange={setOpen} label={label} items={items} selectedKey={selected?.id ?? null}
          selectedLabel={selected?.label || value || undefined} placeholder={t.choose}
          inputValue={query} onInputChange={setQuery} emptyText={m.noCountries} loadingText={m.loading}
          onSelectionChange={id => onChange(id === 'unset' ? '' : id)} />
      )}
    </div>
    {selected && locale !== 'en' && <span lang="en" className="text-sm text-[var(--color-muted)]">{selected.english}</span>}
  </>
}
