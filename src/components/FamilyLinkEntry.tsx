import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/auth-context'
import { familyMessages } from '../i18n/family'
import { familyLinkMessages } from '../i18n/family-links'
import { useLocale } from '../i18n/locale-context'
import { memberDeadline } from '../lib/member-deadline'

export function FamilyLinkEntry({to = '/family'}: {to?: string}) {
  const { locale } = useLocale()
  const { api } = useAuth()
  const [pending, setPending] = useState(false)
  useEffect(() => {
    const family = api.family
    if (!family) return
    const request = new AbortController()
    let timeout: number | undefined
    void memberDeadline(request.signal, signal => family.listFamilyLinks(signal)).then(({ items }) => {
      if (request.signal.aborted) return
      const until = Math.max(0, ...items.flatMap(row =>
        row.state === 'confirm' && row.expiresAt ? [Date.parse(row.expiresAt)] : []))
      const remaining = until - Date.now()
      setPending(remaining > 0)
      if (remaining > 0) timeout = window.setTimeout(() => setPending(false), remaining)
    }).catch(() => {
      // The family page has its own retry. A badge failure must not block profile editing.
      if (!request.signal.aborted) setPending(false)
    })
    return () => { request.abort(); window.clearTimeout(timeout) }
  }, [api.family])

  return <Link className="inline-flex min-h-11 flex-wrap items-center gap-2 underline underline-offset-4" to={to}>
    {familyMessages[locale].members}
    {pending && <span className="status-pill">{familyLinkMessages[locale].incoming}</span>}
  </Link>
}
