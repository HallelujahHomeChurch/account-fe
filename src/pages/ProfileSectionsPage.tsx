import { Button, Card, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useEffect, useRef, useState } from 'react'
import { useLocale } from '../i18n/locale-context'
import { familyMessages } from '../i18n/family'
import { memberDetailsMessages } from '../i18n/member-details'
import { sectionMessages } from '../i18n/sections'
import { MemberDetailsError, MemberSectionClient, MemberSubjectClient, sectionFields, type ProfileSubject, type MemberTransportFetch } from '../lib/member-details'

type Category = keyof typeof sectionFields
type Editor = { client: MemberSectionClient; original: Record<string, string>; etag: string | null }

export function ProfileSectionsPage({ owner, send, allowed }: { allowed: boolean; owner: string; send: MemberTransportFetch }) {
  const { locale, messages } = useLocale()
  const t = sectionMessages[locale]
  const f = familyMessages[locale]
  const [people, setPeople] = useState<ProfileSubject[]>([])
  const [person, setPerson] = useState<ProfileSubject>()
  const [category, setCategory] = useState<Category>()
  const [editor, setEditor] = useState<Editor>()
  const [values, setValues] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<MemberSectionClient>()
  const [problem, setProblem] = useState<'failed' | 'uncertain' | 'saved'>()
  const [masked, setMasked] = useState(document.hidden)
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const controller = useRef<AbortController | null>(null)
  const fields = category ? sectionFields[category].filter(k => k !== 'gender') : []
  const changes = Object.fromEntries(fields.filter(k => values[k] !== undefined && values[k].trim() !== (editor?.original[k] ?? ''))
    .map(k => [k, values[k].trim() || null]))

  function reset() {
    controller.current?.abort()
    controller.current = null
    setCode('')
    setPeople([])
    setPerson(undefined)
    setCategory(undefined)
    setValues({})
    setEditor(undefined)
    setPending(undefined)
    setBusy(false)
    setProblem(undefined)
  }

  useEffect(() => {
    // A short switch to the authenticator must not discard the draft or operation ID.
    let timeout: ReturnType<typeof setTimeout> | undefined
    let hiddenAt = 0
    const hide = () => {
      clearTimeout(timeout)
      setCode('')
      setMasked(document.hidden)
      if (document.hidden) {
        hiddenAt = Date.now()
        timeout = setTimeout(reset, 90000)
      } else if (hiddenAt && Date.now() - hiddenAt >= 90000) reset()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', reset)
    return () => {
      clearTimeout(timeout)
      controller.current?.abort()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', reset)
    }
  }, [])

  async function submit() {
    if (document.hidden || !allowed || controller.current || !/^\d{6}$/.test(code)) return
    const request = new AbortController()
    controller.current = request
    const { signal } = request
    setCode('')
    setBusy(true)
    setProblem(undefined)
    try {
      if (pending) {
        await pending.reconcile(signal, code)
      } else if (!people.length) {
        const rows = await new MemberSubjectClient(send, owner).subjects(code, signal)
        if (!signal.aborted) setPeople(rows)
        return
      } else if (editor) {
        await editor.client.patch(changes, editor.etag, signal, code)
      } else if (category && person) {
        const client = new MemberSectionClient(send, owner, { purpose: 'member_edit', section: category, subjectId: person.subjectId })
        const result = await client.read(fields, signal, code)
        if (!signal.aborted) {
          setEditor({ client, original: result.values, etag: result.etag })
          setValues(result.values)
        }
        return
      } else return
      if (signal.aborted) return
      reset()
      setProblem('saved')
    } catch (error) {
      if (signal.aborted) return
      const check = pending ?? (error instanceof MemberDetailsError && error.uncertain ? editor?.client : undefined)
      reset()
      setPending(check?.hasPendingWrite ? check : undefined)
      setProblem(check ? 'uncertain' : 'failed')
    } finally {
      if (controller.current === request) {
        controller.current = null
        setBusy(false)
      }
    }
  }

  if (!allowed || masked) return <Skeleton className="account-page-skeleton" label={messages.profile.loading} />
  const label = (p: ProfileSubject) => p.kind === 'self' ? t.self : f[p.kind] + ' · ' + p.subjectId.slice(0, 8).toUpperCase()
  const action = pending ? t.reconcile : editor ? t.save : category ? t.read : t.unlock
  const names: Record<string, string> = { ...memberDetailsMessages[locale], ...t }
  return <section className="account-document" data-sentry-block data-sentry-mask>
    <div className="page-heading"><h1>{t.title}</h1></div>
    <Card className="panel-card settings-card wrap-anywhere">
      <Card.Content className="grid gap-3">
        <p>{t.hint}</p>
        {problem && <p role={problem === 'saved' ? 'status' : 'alert'}>{t[problem]}</p>}
        {!person && people.map(row => <Button key={row.subjectId} onPress={() => setPerson(row)}>{label(row)}</Button>)}
        {person && <strong>{label(person)}{category && ' · ' + t[category]}</strong>}
        {person && !category && (Object.keys(sectionFields) as Category[]).filter(key => person.kind !== 'self' || key !== 'dependent_basic')
          .map(key => <Button variant="secondary" key={key} onPress={() => setCategory(key)}>{t[key]}</Button>)}
        {editor && <>
          <p>{t.clear}</p>
          {fields.map(key => <TextField key={key} isDisabled={busy} value={values[key] ?? ''}
            onChange={value => setValues(previous => ({ ...previous, [key]: value }))}>
            <Label>{names[key]}</Label>
            <Input autoComplete="off" />
          </TextField>)}
        </>}
        {(!people.length || category) && <>
          <TextField value={code} onChange={setCode} isDisabled={busy}>
            <Label>{t.code}</Label>
            <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} />
          </TextField>
          <Button isDisabled={busy || !/^\d{6}$/.test(code) || (!!editor && !Object.keys(changes).length)} onPress={() => void submit()}>{action}</Button>
        </>}
        {(!!people.length || pending) && <Button variant="secondary" isDisabled={busy} onPress={reset}>{f.cancel}</Button>}
      </Card.Content>
    </Card>
  </section>
}
