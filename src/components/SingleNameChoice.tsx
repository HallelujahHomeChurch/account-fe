import { useLocale } from '../i18n/locale-context'
import { memberDetailsMessages } from '../i18n/member-details'

export function SingleNameChoice({ single, disabled, change }: {
  single: boolean
  disabled: boolean
  change: (single: boolean) => void
}) {
  const { locale } = useLocale()
  const t = memberDetailsMessages[locale]
  return <div className="member-wide member-single-choice">
    <label className="member-single-choice__label"><input type="checkbox" checked={single} disabled={disabled}
      onChange={event => change(event.currentTarget.checked)} /><span>{t.singleChoice}</span></label>
    {single && <p className="member-single-choice__help">{t.singleHelp}</p>}
  </div>
}
