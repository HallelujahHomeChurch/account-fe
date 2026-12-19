import { Avatar, Button, Dialog, Skeleton } from '@hallelujahhomechurch/ui'
import { UsersRound } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { relationshipLabel } from '../i18n/family-relationship'
import { familyLabel, familyLinkMessages } from '../i18n/family-links'
import { useLocale } from '../i18n/locale-context'
import type { AccountApi } from '../lib/api'
import { memberDeadline } from '../lib/member-deadline'
import type { FamilyContacts } from '../lib/member-details'

type Choice = { linkId: string; label: string; relationship: string }
type Props = {
  client: AccountApi['family']
  contacts: FamilyContacts
  hasValues: boolean
  onPick: (linkId: string, value: {name: string; mobile: string; relationship?: string}) => void
  disabled: boolean
}

export function FamilyContactPicker({ client, contacts, hasValues, onPick, disabled }: Props) {
  const { locale, messages } = useLocale()
  const t = familyLinkMessages[locale]
  const [open, setOpen] = useState(false)
  const [choices, setChoices] = useState<Choice[]>()
  const [replace, setReplace] = useState<Choice>()
  const [failed, setFailed] = useState(false)
  const request = useRef<AbortController | null>(null)

  function close() {
    request.current?.abort()
    request.current = null
    setOpen(false)
    setChoices(undefined)
    setReplace(undefined)
    setFailed(false)
  }

  useLayoutEffect(() => {
    close()
    const hide = () => { if (document.hidden) close() }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', close)
    return () => {
      request.current?.abort()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', close)
    }
  }, [client, contacts, disabled])

  async function load(choice?: Choice) {
    if (disabled || document.hidden || request.current) return
    const attempt = new AbortController()
    request.current = attempt
    setOpen(true)
    setChoices(undefined)
    setReplace(undefined)
    try {
      if (choice) {
        // Request the two private fields only after an explicit selection.
        const value = await memberDeadline(attempt.signal, signal => contacts.get(choice.linkId, signal))
        if (attempt.signal.aborted || document.hidden) return
        onPick(choice.linkId, choice.relationship ? {...value,relationship:choice.relationship} : value)
        close()
      } else {
        const [{ items }, permissions] = await memberDeadline(attempt.signal, signal =>
          Promise.all([client.listFamilyLinks(signal), contacts.list(signal)]))
        if (attempt.signal.aborted) return
        const allowed = new Set(permissions.filter(row => row.available).map(row => row.linkId))
        setChoices(items.filter(row => row.state === 'linked' && allowed.has(row.linkId))
          .map(row => ({linkId: row.linkId, label: familyLabel(row, items, t.member), relationship: relationshipLabel(locale,row.relationship)})))
      }
    } catch {
      if (!attempt.signal.aborted) setFailed(true)
    } finally {
      if (request.current === attempt) request.current = null
    }
  }

  return <Dialog title={t.pick} closeLabel={messages.security.cancel}
    isOpen={open} onOpenChange={next => next ? void load() : close()}
    trigger={<Button variant="secondary" isDisabled={disabled}><UsersRound size={16} aria-hidden />{t.pick}</Button>}>
    <div data-sentry-mask data-sentry-block className="grid min-w-0 gap-4 wrap-anywhere">
      {failed ? <p role="alert">{t.failed}</p> : replace ? <>
        <strong><bdi>{replace.label}</bdi></strong>
        <p>{t.replaceHint}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onPress={() => setReplace(undefined)}>{messages.security.cancel}</Button>
          <Button onPress={() => void load(replace)}>{t.replace}</Button>
        </div>
      </> : !choices ? <Skeleton label={messages.profile.loading} /> : !choices.length ? <p>{t.none}</p> : <>
        <p>{t.pickHint}</p>
        {choices.map(choice => <div key={choice.linkId} className="flex flex-wrap items-center gap-2 border-t border-[var(--color-line)] pt-3">
          <Avatar name={choice.label} size="sm" />
          <bdi className="min-w-0 flex-1 font-semibold">{choice.label}</bdi>
          {choice.relationship && <bdi className="text-sm">{choice.relationship}</bdi>}
          <Button onPress={() => hasValues ? setReplace(choice) : void load(choice)}>{t.use}</Button>
        </div>)}
      </>}
    </div>
  </Dialog>
}
