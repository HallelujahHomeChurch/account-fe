import { useReleaseHold } from '../lib/use-release-hold'
import { PassportNameField } from '../components/PassportNameField'
import { invalidPassportNamePatch, passportNameKeys, passportNamePatch } from '../lib/passport-name'
import { validDependentFullName, validMemberName, validBirthday } from '../lib/member-quality'
import { MobileNumberField } from '../components/MobileNumberField'
import { isPossibleMobile, normalizeMobile, splitMobile } from '../lib/mobile-number'
import { SingleNameChoice } from '../components/SingleNameChoice'
import './profile-sections.css'
import { PassportPhotoPanel } from './PassportPhotoPanel'
import { passportPhotoMessages } from '../i18n/passport-photo'
import { MemberGenderSelect } from '../components/MemberGenderSelect'
import { Button, Card, Input, Label, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useEffect, useRef, useState } from 'react'
import { useLocale } from '../i18n/locale-context'
import { familyMessages } from '../i18n/family'
import { memberDetailsMessages } from '../i18n/member-details'
import { sectionMessages } from '../i18n/sections'
import { MemberDetailsError, MemberSectionClient, MemberSubjectClient, PassportPhotoClient, sectionFields, type ProfileSubject, type MemberTransportFetch } from '../lib/member-details'

type Category = keyof typeof sectionFields
type Editor = { client: MemberSectionClient; original: Record<string, string>; etag: string | null }

export function ProfileSectionsPage({ owner, send, allowed, photoEnabled }: { allowed: boolean; photoEnabled?: boolean; owner: string; send: MemberTransportFetch }) {
  const { locale, messages } = useLocale()
  const t = sectionMessages[locale]
  const f = familyMessages[locale]
  const [directory] = useState(() => new MemberSubjectClient(send, owner))
  const [people, setPeople] = useState<ProfileSubject[]>([])
  const [person, setPerson] = useState<ProfileSubject>()
  const [category, setCategory] = useState<Category>()
  const [photo, setPhoto] = useState<PassportPhotoClient>()
  const [editor, setEditor] = useState<Editor>()
  const [values, setValues] = useState<Record<string, string>>({})
  const [phone,setPhone] = useState(splitMobile(null))
  const [pending, setPending] = useState<MemberSectionClient>()
  const [problem, setProblem] = useState<'failed' | 'uncertain' | 'saved' | 'reread'>()
  const [masked, setMasked] = useState(document.hidden)
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  useReleaseHold(Boolean(editor || pending || photo || busy || problem === 'uncertain'))
  const controller = useRef<AbortController | null>(null)
  const nameSupported = category === 'dependent_basic' && directory.supportsSingleName
  const fullSupported = category === 'dependent_basic' && directory.supportsDependentFullName
  const passportNameEnabled = category === 'travel' && directory.supportsPassportName
  const fields = category ? [...(passportNameEnabled ? ['passportName'] : []), ...(fullSupported ? ['fullName'] : []), ...sectionFields[category], ...(nameSupported ? ['singleName'] : [])] : []
  const full = fullSupported && editor?.original.fullName !== undefined
  const single = nameSupported && values.singleName != null
  const needsSplit = !single && !!editor?.original.singleName
  const invalidName = full ? !validDependentFullName(values.fullName)
    : single ? !values.singleName.trim() || [...values.singleName.trim()].length > 128
    : needsSplit && (!values.familyName?.trim() || !values.givenName?.trim())
  const changes = Object.fromEntries(fields.filter(k => !passportNameKeys.includes(k) && values[k] !== undefined &&
    values[k].trim() !== ((k === 'fullName' ? editor?.original[k]?.trim() : editor?.original[k]) ?? ''))
    .map(k => [k, values[k].trim() || null]))

  if (passportNameEnabled) Object.assign(changes, passportNamePatch(values, editor?.original))
  const invalidField = Object.keys(changes).find(key => {
    if (key === 'passportName') return invalidPassportNamePatch(changes)
    const value = changes[key]
    if (!value) return false
    if (key === 'birthDate') return !validBirthday(value)
    return ['familyName','givenName','singleName','emergencyName'].includes(key) && !validMemberName(value)
  })
  const phoneKey = category === 'emergency' ? 'emergencyMobile' : 'mobile'
  const invalidPhone = phoneKey in changes && !isPossibleMobile(changes[phoneKey])
  if (single && !editor?.original.singleName) {
    changes.familyName = null
    changes.givenName = null
  } else if (!single && editor?.original.singleName) {
    changes.singleName = null
  }

  function reset() {
    controller.current?.abort()
    controller.current = null
    setCode('')
    setPeople([])
    setPerson(undefined)
    setCategory(undefined)
    setPhone(splitMobile(null))
    setValues({})
    setEditor(undefined)
    setPhoto(undefined)
    setPending(undefined)
    setBusy(false)
    setProblem(undefined)
  }

  useEffect(() => {
    // A short switch to the authenticator must not discard the draft or operation ID.
    let timeout: ReturnType<typeof setTimeout> | undefined
    let hiddenAt = 0
    let resume: AbortController | undefined
    const hide = () => {
      clearTimeout(timeout)
      setCode('')
      resume?.abort()
      setMasked(true)
      if (document.hidden) {
        hiddenAt = Date.now()
        timeout = setTimeout(reset, 90000)
      } else if (!directory.binding || !hiddenAt || Date.now() - hiddenAt >= 90000) {
        reset()
        setMasked(false)
      } else {
        const attempt = new AbortController()
        resume = attempt
        void directory.sameSession(attempt.signal).catch(() => false).then(ok => {
          if (attempt.signal.aborted || document.hidden) return
          if (!ok || Date.now() - hiddenAt >= 90000) reset()
          setMasked(false)
        })
      }
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', reset)
    return () => {
      clearTimeout(timeout)
      resume?.abort()
      controller.current?.abort()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', reset)
    }
  }, [directory])

  async function submit() {
    if (invalidPhone || !!invalidField || invalidName || document.hidden || !allowed || controller.current || !/^\d{6}$/.test(code)) return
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
        const rows = await directory.subjects(code, signal)
        if (!signal.aborted) setPeople(rows)
        return
      } else if (editor) {
        await editor.client.patch(changes, editor.etag, signal, code)
      } else if (category && person) {
        const client = new MemberSectionClient(send, owner, { purpose: 'member_edit', section: category, subjectId: person.subjectId })
        const result = await client.read(fields, signal, code)
        if (!signal.aborted) {
          if (!directory.binding || client.binding !== directory.binding) throw new Error()
          setEditor({ client, original: result.values, etag: result.etag })
          setPhone(splitMobile(result.values[phoneKey] ?? null))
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
      setProblem(check?.hasPendingWrite ? 'uncertain' : check ? 'reread' : 'failed')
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
      <Card.Content className="profile-section-fields grid gap-3">
        {!photo && <p>{t.hint}</p>}
        {problem && <p role={problem === 'saved' ? 'status' : 'alert'}>{t[problem]}</p>}
        {!person && people.map(row => <Button key={row.subjectId} onPress={() => setPerson(row)}>{label(row)}</Button>)}
        {person && !photo && <strong>{label(person)}{category && ' · ' + t[category]}</strong>}
        {person && photoEnabled && photo && <PassportPhotoPanel client={photo} person={label(person)}
          onLocked={() => { reset(); setProblem('failed') }} />}
        {person && !category && !photo && (Object.keys(sectionFields) as Category[]).filter(key => person.kind !== 'self' || key !== 'dependent_basic')
          .map(key => <Button variant="secondary" key={key} onPress={() => setCategory(key)}>{t[key]}</Button>)}
        {person && !category && !photo && photoEnabled && directory.binding &&
          <Button variant="secondary" onPress={() => setPhoto(new PassportPhotoClient(send, owner, person, directory.binding))}>
            {passportPhotoMessages[locale].title}
          </Button>}
        {editor && <>
          <p>{t.clear}</p>
          {nameSupported && !full && (single || directory.singleNameEnabled) &&
            <SingleNameChoice single={single} disabled={busy || !directory.singleNameEnabled}
              change={useSingle => {
                const next = {...values}
                if (useSingle) {
                  next.singleName = editor.original.singleName ?? ''
                  delete next.familyName
                  delete next.givenName
                } else {
                  delete next.singleName
                  next.familyName = editor.original.familyName ?? ''
                  next.givenName = editor.original.givenName ?? ''
                }
                setValues(next)
              }} />}
          {category === 'travel' && <PassportNameField values={values} enabled={passportNameEnabled} busy={busy}
            invalid={invalidField === 'passportName'} change={next => setValues(previous => ({...previous, ...next}))} />}
          {fields.filter(key => !passportNameKeys.includes(key)).filter(key => key === 'fullName' ? full : key === 'singleName' ? single : !((full || single) && ['familyName','givenName'].includes(key)))
            .map(key => key === phoneKey
            ? <MobileNumberField key={key} draft={phone} name={key} label={names[key]} isDisabled={busy}
                invalid={invalidPhone} onDirty={next => {
                  setPhone(next)
                  const value = normalizeMobile(next.raw,next.region,key === 'mobile' ? 'mobile' : 'emergency')
                  setValues(previous => ({...previous,[key]:value ?? ''}))
                }} />
            : key === 'gender'
            ? <MemberGenderSelect key={key} isDisabled={busy} value={values.gender || null}
                onChange={gender => setValues(previous => ({ ...previous, gender: gender ?? '' }))} />
            : <TextField key={key} isDisabled={busy || (key === 'singleName' && !directory.singleNameEnabled)}
              isInvalid={invalidField === key || (key === 'singleName' || key === 'fullName' ? invalidName : needsSplit && ['familyName','givenName'].includes(key) && !values[key]?.trim())}
              isRequired={key === 'fullName' || key === 'singleName' || (needsSplit && ['familyName','givenName'].includes(key))} value={values[key] ?? ''}
            onChange={value => setValues(previous => ({ ...previous, [key]: value }))}>
            <Label>{names[key]}</Label>
            <Input autoComplete="off" />
            {key === 'fullName' && invalidName && <span role="alert">{t.invalidFullName}</span>}
            {invalidField === key && <span role="alert">{memberDetailsMessages[locale].invalid}</span>}
          </TextField>)}
        </>}
        {(!people.length || category) && <>
          <TextField value={code} onChange={setCode} isDisabled={busy}>
            <Label>{t.code}</Label>
            <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} />
          </TextField>
          <Button isDisabled={busy || invalidPhone || !!invalidField || invalidName || !/^\d{6}$/.test(code) || (!!editor && !Object.keys(changes).length)} onPress={() => void submit()}>{action}</Button>
        </>}
        {(!!people.length || pending) && <Button variant="secondary" isDisabled={busy} onPress={reset}>{f.cancel}</Button>}
      </Card.Content>
    </Card>
  </section>
}
