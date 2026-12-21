import { useLocale } from '../i18n/locale-context'
import { memberDetailsMessages } from '../i18n/member-details'

export function SingleNameChoice({ single, disabled, change }: {
  single: boolean
  disabled: boolean
  change: (single: boolean) => void
}) {
  const { locale } = useLocale()
  const t = memberDetailsMessages[locale]
  return <div className="member-wide">
    <label><input type="checkbox" checked={single} disabled={disabled}
      onChange={event => change(event.currentTarget.checked)} /> {t.singleChoice}</label>
    {single && <p className="text-sm">{t.singleHelp}</p>}
  </div>
}
