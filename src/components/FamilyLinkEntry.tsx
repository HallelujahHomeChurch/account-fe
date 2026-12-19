import { Link } from 'react-router-dom'
import { familyMessages } from '../i18n/family'
import { familyLinkMessages } from '../i18n/family-links'
import { useLocale } from '../i18n/locale-context'

export function FamilyLinkEntry({to = '/family',pending}: {to?: string;pending:boolean}) {
  const { locale } = useLocale()
  return <Link className="inline-flex min-h-11 flex-wrap items-center gap-2 underline underline-offset-4" to={to}>
    {familyMessages[locale].members}
    {pending && <span className="status-pill">{familyLinkMessages[locale].incoming}</span>}
  </Link>
}
