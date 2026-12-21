import { PhoneField, type PhoneDraft } from '@hallelujahhomechurch/ui'
import { useLocale } from '../i18n/locale-context'
import { memberDetailsMessages } from '../i18n/member-details'

const messages = {
  en: { hint:'Choose a country code or paste a + number. The + number sets the country code. Edit or clear it to change the code.', preview:'International number', region:'Choose a country code.', invalid:'Check the number and country code.', extension:'Remove the extension.' },
  'zh-Hant': { hint:'請選擇國碼，或貼上以 + 開頭的國際號碼。國際號碼會自動指定國碼，請修改或清空號碼再切換。', preview:'國際號碼', region:'請選擇國碼。', invalid:'請確認電話號碼與國碼。', extension:'請移除分機號碼。' },
  'zh-Hans': { hint:'请选择国家区号，或粘贴以 + 开头的国际号码。国际号码会自动指定区号，请修改或清空号码再切换。', preview:'国际号码', region:'请选择国家区号。', invalid:'请检查电话号码和国家区号。', extension:'请移除分机号码。' },
  ja: { hint:'国番号を選択するか、+ で始まる国際番号を貼り付けてください。+ の番号が優先されます。国番号を変えるには番号を編集または削除してください。', preview:'国際番号', region:'国番号を選択してください。', invalid:'電話番号と国番号を確認してください。', extension:'内線番号を削除してください。' },
  ko: { hint:'국가 코드를 선택하거나 +로 시작하는 국제 전화번호를 붙여 넣으세요. + 번호가 우선합니다. 국가 코드를 변경하려면 번호를 수정하거나 지우세요.', preview:'국제 전화번호', region:'국가 코드를 선택하세요.', invalid:'전화번호와 국가 코드를 확인하세요.', extension:'내선 번호를 삭제하세요.' },
}

export function MobileNumberField({
  draft, label, name = 'mobile', isDisabled, onDirty, invalid,
}: {
  label?: string
  name?: string
  draft: PhoneDraft
  isDisabled: boolean
  onDirty: (value: PhoneDraft) => void
  invalid?: boolean
}) {
  const { locale } = useLocale()
  const t = memberDetailsMessages[locale]
  const copy = messages[locale]
  return <PhoneField
    name={name} locale={locale} disabled={isDisabled} invalid={invalid}
    labels={{ ...copy, required:copy.invalid, countryCode:t.countryCode, noCountries:t.noCountries, number:label ?? t.mobile }}
    value={draft} onChange={onDirty} rules={{ required:false, use:name === 'mobile' ? 'mobile' : 'emergency' }}
  />
}
