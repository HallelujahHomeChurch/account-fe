import { annualChoice, officeTicket, passportPending } from '../lib/annual-ticket'
import { RegistrationPassport } from '../components/RegistrationPassport'
import { windowMessages } from '../i18n/registration-window'
import type { WindowClient } from '../lib/operations-api'
import type { RegistrationWindowMember } from '@hallelujahhomechurch/operations-client'
import { Button, Card, Input, Label, TextField } from '@hallelujahhomechurch/ui'
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { Link, UNSAFE_DataRouterContext } from 'react-router-dom'
import { DirtyNavigationGuard } from '../components/DirtyNavigationGuard'
import { RegistrationAnswer } from '../components/RegistrationAnswer'
import { useLocale } from '../i18n/locale-context'
import { sectionMessages } from '../i18n/sections'
import { familyMessages } from '../i18n/family'
import { memberDetailsMessages } from '../i18n/member-details'
import { registrationMessages } from '../i18n/registrations'
import { selfProfileMessages } from '../i18n/self-profile'
import { registrationMemberMessages } from '../i18n/registration-member'
import { requestedFields } from '../lib/registration-member'
import { formMessages } from '../i18n/registration-form'
import { annualExcess, type AnnualGuestConsent, MemberSubjectClient, type MemberTransportFetch, type AnnualDependent, type EventPassport, type ProfileSubject } from '../lib/member-details'
import { memberDeadline } from '../lib/member-deadline'
import type { RegistrationFormClient } from '../lib/operations-api'
import { project, validateWithProfile, type Draft } from '../lib/registration-form'

type EventForm = Awaited<ReturnType<RegistrationFormClient['listRegistrationForms']>>['rows'][number]
type Review = Awaited<ReturnType<RegistrationFormClient['reviewRegistrationForm']>>
type Props = {
  editingEvent?: string
  setEditingEvent?: (id: string | undefined) => void
  scheduled?: { direct?: boolean; row: RegistrationWindowMember; api: WindowClient; refresh: (submitted?: boolean) => void }
  paused?: boolean
  selfService?: boolean
  hasAuthenticator?: boolean
  owner: string
  send: MemberTransportFetch
  client: RegistrationFormClient
  intake: boolean
  // Only a test harness can supply the final action. Account never injects it.
  testSubmit?: RegistrationFormClient['submitMyRegistration']
}

function cutoff(row: EventForm) {
  return Math.min(Date.parse(row.visibleUntil), Date.parse(row.endsAt))
}

const maxBodyBytes = 64 * 1024
function overLimit(body: object) {
  return new TextEncoder().encode(JSON.stringify(body)).byteLength - maxBodyBytes
}

function enabled(value: unknown) { return value === true }

export function RegistrationFormPilot(props: Props) {
  const { locale, messages } = useLocale()
  const t = formMessages[locale]
  const w = windowMessages[locale]
  const [open, setOpen] = useState(props.scheduled?.direct === true)
  const editing = props.setEditingEvent
  const eventId = props.scheduled?.row.eventId
  useLayoutEffect(() => {
    if (!open || !eventId || !editing) return
    editing(eventId)
    return () => editing(undefined)
  }, [editing, eventId, open])
  const submitting = useRef(false)
  const [hidden, setHidden] = useState(document.hidden)
  const paused = props.paused || hidden
  const [notice, setNotice] = useState('')
  function close(message = '') {
    if (props.scheduled && message) {
      const status = registrationMessages[locale]
      props.scheduled.refresh(message === status.uncertain || message === status.pending)
    }
    setNotice(message)
    setOpen(false)
  }
  const interrupted = useEffectEvent(() => {
    if (submitting.current) {
      submitting.current = false
      close(registrationMessages[locale].uncertain)
    } else setOpen(false)
  })
  useLayoutEffect(() => {
    const hide = () => interrupted()
    const visibility = () => setHidden(document.hidden)
    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  if (props.selfService && props.intake) return null
  if (paused && (!open || (props.selfService && !props.hasAuthenticator))) return null
  if (props.selfService && !props.hasAuthenticator) return <p>
    {props.scheduled ? w.mfa : selfProfileMessages[locale].mfa}{' '}
    {props.scheduled
      ? <Link className="underline" to="/security#mfa" state={{ registrationEvent: props.scheduled.row.eventId }}>{messages.security.enableMfa}</Link>
      : <a className="underline" href="/security#mfa">{messages.security.enableMfa}</a>}
  </p>
  if (open) return <Editor key={props.owner} {...props} paused={paused} close={close} submitting={submitting} />
  return <div className="grid gap-3">
    {notice && <p role="alert">{notice}</p>}
    <Button isDisabled={!!props.editingEvent && props.editingEvent !== eventId} onPress={() => setOpen(true)}>{props.scheduled ? w.start : t.start}</Button>
  </div>
}

const familyBooking={
 'zh-Hant':['我受以下家人委託，同意辦公室使用他們本場提供的護照資料代訂國際機票。缺件者補齊核對後才可訂票。','資料超過單次送件上限。請先取消勾選部分家人，其他人的答案會保留。'],
 'zh-Hans':['我受以下家人委托，同意办公室使用他们本场提供的护照资料代订国际机票。缺件者补齐核对后才可订票。','资料超过单次送件上限。请先取消勾选部分家人，其他人的答案会保留。'],
 en:['I am authorized by the following family members to let staff use their passports for international flight bookings after verification.','This application is too large. Deselect some family members. Other answers will be kept.'],
 ja:['以下の家族の委任に基づき、確認後に旅券情報を国際航空券の手配に利用することに同意します。','容量を超えました。対象者を減らしてください。他の回答は残ります。'],
 ko:['아래 가족의 위임에 따라 확인 후 여권 정보를 국제선 항공권 예약에 사용하는 데 동의합니다.','전송 크기를 초과했습니다. 일부 가족의 선택을 해제하세요. 다른 답변은 유지됩니다.'],
}
const householdText = {
 'zh-Hant':['我要為我管理的兒童或長輩代報，驗證後顯示姓名。','選擇代報對象。聯絡方式沿用我的手機及 Email，取消勾選會清除該人的答案和證件資料。','找不到可代報的兒童或長輩。','我有權替勾選的家人報名，並同意本場使用他們的姓名、生日、性別及我的聯絡方式。'],
 'zh-Hans':['我要为我管理的儿童或长辈代报，验证后显示姓名。','选择代报对象。联系方式沿用我的手机及 Email，取消勾选会清除该人的答案和证件资料。','找不到可代报的儿童或长辈。','我有权替勾选的家人报名，并同意本场使用他们的姓名、生日、性别及我的联系方式。'],
 en:['Show children or elders in my care after verification.','Participants use my phone and email. Deselecting someone clears their answers and passport.','No eligible dependents found.','I am authorized to register these people and share their names, birth dates and gender with my contact details.','Add dependent passports to the original registration. Select “Not confirmed” if verification is pending.'],
 ja:['認証後に扶養する子どもや高齢者を表示します。','回答前に対象者を選択してください。私の電話とメールを使用します。','対象者はいません。','代理申込の権限があり、氏名、生年月日、性別と私の連絡先の利用に同意します。','旅券は元の申込で追加します。未確認なら未確認を選んでください。'],
 ko:['인증 후 돌보는 어린이나 어르신을 표시합니다.','답변 전에 대상자를 선택하세요. 내 전화번호와 이메일을 사용합니다.','대상자가 없습니다.','대리 신청 권한이 있으며 이름, 생년월일, 성별과 내 연락처 사용에 동의합니다.','여권은 원래 신청서에 추가하세요. 확인 전이면 미확인을 선택하세요.'],
}
const authorization = {
 'zh-Hant':'我同意本場使用我的姓名、電話、Email、生日及性別。若選辦公室代訂，我委託同工依本次確認的護照資料購票。資料保留至活動結束後 30 天。請輸入新一期驗證碼。',
 'zh-Hans':'我同意本场使用我的姓名、电话、Email、生日及性别。若选办公室代订，我委托同工依本次确认的护照资料购票。资料保留至活动结束后 30 天。请输入新一期验证码。',
 en:'I agree to share my name, phone, email, birthday and gender for this event. If I requested office booking, I authorize staff to use my confirmed passport details to buy tickets. Records are kept for 30 days after the event. Enter a new authenticator code.',
 ja:'この行事のために氏名、電話、メール、生年月日、性別の利用に同意します。航空券手配を選択した場合は旅券情報を使う購入を事務局に委託します。行事終了後30日まで保存されます。新しい認証コードを入力してください。',
 ko:'이 행사에 이름, 전화번호, 이메일, 생년월일과 성별을 제공하는 데 동의합니다. 항공권 대행을 선택한 경우 확인한 여권 정보로 예약을 위임합니다. 행사 종료 30일 후까지 보관합니다. 새 인증 코드를 입력하세요.',
}
function Editor({ scheduled, owner, send, client, intake, testSubmit, selfService, paused, close, submitting }: Props & { submitting: {current:boolean}; close: (message?: string) => void }) {
  const { locale } = useLocale()
  const t = formMessages[locale]
  const r = registrationMessages[locale]
  const w = windowMessages[locale]
  const [operationId] = useState(() => crypto.randomUUID())
  const m = registrationMemberMessages[locale]
  const [consent, agree] = useState(false)
  const [grant, setGrant] = useState<Awaited<ReturnType<MemberSubjectClient['reviewRegistration']>>>()
  const [expired, setExpired] = useState(false)
  const s = sectionMessages[locale]
  const leave = memberDetailsMessages[locale].leave
  const router = useContext(UNSAFE_DataRouterContext)
  const [directory] = useState(() => new MemberSubjectClient(send, owner))
  const [code, setCode] = useState('')
  const [people, setPeople] = useState<ProfileSubject[]>([])
  const [checked, setChecked] = useState<string[]>([])
  const [events, setEvents] = useState<EventForm[]>()
  const [event, setEvent] = useState<EventForm>()
  const [draft, setDraft] = useState<Draft>({})
  const [page, setPage] = useState(0)
  const [review, setReview] = useState<Review>()
  const [savingPassport, setSavingPassport] = useState(false)
  const [editingPassport, setEditingPassport] = useState(false)
  const [passportReady, setPassportReady] = useState(false)
  const [invalid, setInvalid] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const [household,setHousehold]=useState(false)
  const [guestIds,setGuestIds]=useState<string[]>([])
  const copy=householdText[locale]
  const guests=grant?.dependents?.filter(g=>guestIds.includes(g.subjectId)) ?? []
  const selected = [...people.filter(p => checked.includes(p.subjectId)),...guests]
  const subjects = selected.map(p => p.subjectId)
  const projected = event && project(event.form, subjects.length, draft)
  const fields = event ? requestedFields(event.form) : []
  const selfOnly = selected.length === 1 && selected[0].kind === 'self'
  const dirty = !!Object.keys(draft).length
  const missing = scheduled && grant && !dirty ? projected?.pages.flatMap(page => page.fields)
    .filter(field => validateWithProfile(field, grant.available) === 'profile') : undefined
  const protectedAnnual = scheduled?.row.mode==='live' && 'annualConsent' in scheduled.row && scheduled.row.annualConsent===true
  const partyAllowed=selfOnly || (protectedAnnual && selected[0]?.kind==='self' && selected.length===1+guests.length && guests.length===guestIds.length)
  const guestLabel=(guest:AnnualDependent)=>guest.name+' · '+familyMessages[locale][guest.kind]+' · '+guest.subjectId.slice(0,8).toUpperCase()
  const [travelVersion,setTravelVersion]=useState<string>()
  const assisted = !!scheduled && !!event && officeTicket(event.form.ID, draft) && !passportPending(event.form.ID, draft)
  const [documents,setDocuments]=useState<Record<string,EventPassport>>({})
  const nextDocument=assisted && !passportReady ? 0 : guests.findIndex((g,i)=>event && annualChoice(event.form.ID,draft,i+1)==='office' && !documents[g.subjectId])+1
  const needsDocument=!!(assisted && !passportReady) || nextDocument>0
  const passportStep = needsDocument && projected && page === projected.pages.length - 1
  const needsProfile = !!fields?.length
  const submit = import.meta.env.MODE === 'test' && !selfService && !needsProfile && intake && enabled(event?.submissionEnabled)
    && enabled(review?.submissionEnabled) && !review?.full ? testSubmit : undefined
  const label = (person: ProfileSubject) => person.kind === 'self' ? s.self
    : ('name' in person ? guestLabel(person as AnnualDependent) : familyMessages[locale][person.kind] + ' · ' + person.subjectId.slice(0, 8).toUpperCase())

  const delegates=guests.filter((_,n)=>event && officeTicket(event.form.ID,draft,n+1))
  function selectGuest(id:string,include:boolean){
    if(!grant?.dependents || busy || review || !event)return
    const ids=grant.dependents.filter(g=>g.subjectId===id?include:guestIds.includes(g.subjectId)).map(g=>g.subjectId)
    const next=[subjects[0],...ids]
    const retained:Draft={}
    for(const [key,value] of Object.entries(draft)){
      const [index,question]=key.split(':')
      if(index==='-1'){retained[key]=value;continue}
      const position=next.indexOf(subjects[Number(index)])
      if(position>=0)retained[position+':'+question]=value
    }
    setDocuments(previous=>Object.fromEntries(Object.entries(previous).filter(([key])=>next.includes(key))))
    setDraft(project(event.form,next.length,retained).draft)
    agree(false);setCode('');setInvalid('');setProblem('');setGuestIds(ids)
  }
  const [masked, setMasked] = useState(false)
  const hiddenAt = useRef<number | undefined>(undefined)
  const waitingForCode = useEffectEvent(() => {
    const waiting = selfService && !busy && !request.current && ((!grant && !review) || (protectedAnnual && !!review)) &&
      partyAllowed && needsProfile && consent
    setCode('')
    return waiting
  })
  const discard = useEffectEvent(() => close(submitting.current ? r.uncertain : undefined))

  // Both the membership gate and registration list refresh on focus. Keep only
  // the pending code step masked through both checks. Never resume a request.
  useLayoutEffect(() => {
    if (paused) {
      request.current?.abort()
      if (!waitingForCode()) return discard()
      hiddenAt.current ??= Date.now()
      setMasked(true)
    }
    const since = hiddenAt.current
    if (since === undefined) return
    const elapsed = () => Date.now() - since
    if (elapsed() < 0 || elapsed() >= 90_000) return discard()
    const timer = window.setTimeout(discard, 90_000 - elapsed())
    const controller = new AbortController()
    if (!paused) {
      const restore = async () => {
        const valid = await directory.sameSession(controller.signal).catch(() => false)
        if (controller.signal.aborted) return
        if (!valid || elapsed() < 0 || elapsed() >= 90_000) return discard()
        window.clearTimeout(timer)
        hiddenAt.current = undefined
        setMasked(false)
      }
      void restore()
    }
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [paused, directory, people.length])

  useLayoutEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  useEffect(() => {
    if (!events?.length) return
    const end = event ? cutoff(event) : Math.min(...events.map(cutoff))
    let timer: number
    function check() {
      if (end <= Date.now()) close(submitting.current?r.uncertain:r.stale)
      else timer = window.setTimeout(check, Math.min(end - Date.now(), 2_147_483_647))
    }
    check()
    return () => window.clearTimeout(timer)
  }, [close, event, events, r.stale, r.uncertain, submitting])

  function resetConsent(timedOut = false) {
    agree(false)
    setCode('')
    if (!timedOut || protectedAnnual) {
      setPassportReady(false)
      setDocuments({})
      setTravelVersion(undefined)
      setEditingPassport(false)
    }
    setGrant(undefined)
    setReview(undefined)
    setExpired(timedOut)
    setInvalid('')
    setPage(0)
  }

  const expireConsent=useEffectEvent(()=>submitting.current?close(r.uncertain):resetConsent(true))
  useEffect(() => {
    if (!grant) return
    const timer = setTimeout(() => {
      request.current?.abort()
      expireConsent()
    }, Math.max(0, grant.remainingMs()))
    return () => clearTimeout(timer)
  }, [grant])

  function locate(key: string) {
    const index = projected?.pages.findIndex(p => p.fields.some(f => f.key === key)) ?? -1
    if (index < 0) return setProblem(t.invalid)
    setPage(index)
    setInvalid(key)
    requestAnimationFrame(() => {
      const wrapper = document.getElementById('answer-' + key)
      const field = wrapper?.querySelector<HTMLElement>('input,textarea,button') ?? wrapper
      field?.focus()
    })
  }

  function shorten(bytes?: number) {
    setReview(undefined)
    setProblem(bytes ? t.tooLarge + ' (+' + bytes + ' B)' : t.tooLarge)
  }

  async function run(action: 'verify' | 'find' | 'consent' | 'review' | 'submit') {
    if (request.current || document.hidden) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setCode('')
    setProblem('')
    setInvalid('')
    let writing = false
    try {
      await memberDeadline(controller.signal, async signal => {
        let participants = subjects
        if (action === 'verify') {
          const rows = await directory.subjects(code, signal)
          signal.throwIfAborted()
          setPeople(rows)
          return
        }
        if (selfService && action === 'find' && !people.length) {
          const rows = await directory.registrationSubjects(signal)
          signal.throwIfAborted()
          if (rows.length !== 1 || rows[0].kind !== 'self') return close(r.denied)
          participants = [rows[0].subjectId]
          setChecked(participants)
          setPeople(rows)
        }
        const current = await directory.sameSession(signal).catch(() => false)
        signal.throwIfAborted()
        if (!current) return close(r.denied)
        if (!participants.length) return
        if (action === 'find') {
          if (scheduled) {
            const row = scheduled.row
            if (!row.form || row.mode === 'none' || !requestedFields(row.form)?.length) return close(r.stale)
            const currentForm: EventForm = { ...row, form: row.form, submissionEnabled: false, visibleUntil: row.mode === 'trial' ? row.opensAt : row.closesAt }
            setEvents([currentForm])
            setEvent(currentForm)
            return
          }
          const response = await client.listRegistrationForms({ subjects: participants }, signal)
          signal.throwIfAborted()
          setEvents(response.rows.filter(row => {
            if (!(cutoff(row) > Date.now()) || !row.form.Pages.length) return false
            const required = requestedFields(row.form)
            return !!required && (!required.length || (selfService && row.submissionEnabled === false))
          }))
          return
        }
        if (!event || !projected || !(cutoff(event) > Date.now())) return close(r.stale)
        const { eventId, eventVersion, programRevision, surfaceRevision } = event
        if (needsProfile) {
          if (!fields || !selfService || !partyAllowed || event.submissionEnabled !== false) return close(r.denied)
          if (action === 'consent') {
            if (!consent || grant || !/^\d{6}$/.test(code)) return
            const check = await directory.reviewRegistration({
              subjectId: subjects[0], eventId, eventVersion, programRevision, surfaceRevision,
            }, fields, code, signal, ...(protectedAnnual ? household ? [true,true] as const : [true] as const : [] as const))
            signal.throwIfAborted()
            if (check.remainingMs() <= 0 || cutoff(event) <= Date.now()) return close(r.stale)
            if(guestIds.length && check.dependents?.filter(g=>guestIds.includes(g.subjectId)).map(g=>g.subjectId).join()!==guestIds.join())return close(r.stale)
            setGrant(check)
            agree(false)
            setExpired(false)
            return
          }
          if (!grant || grant.remainingMs() <= 0) return resetConsent(true)
        }
        if (needsDocument) return
        const { common, people: answers } = projected
        const application = { programRevision, surfaceRevision, common, people: answers }
        if (scheduled) {
          const mode = scheduled.row.mode
          if (mode === 'none' || !grant || !partyAllowed || !needsProfile) return close(r.denied)
          const body = { eventId, eventVersion, subjects, operationId, mode, application } as const
          if (overLimit(body) > 0) return shorten()
          const choice=protectedAnnual?annualChoice(event.form.ID,draft):undefined
          const party:AnnualGuestConsent[]=[]
          if(protectedAnnual){
            if(!choice || !grant.basicVersion || !grant.additionalVersion)return close(r.denied)
            for(const [i,guest] of guests.entries()){
              const answer=annualChoice(event.form.ID,draft,i+1)
              if(!answer || (answer==='office' && !documents[guest.subjectId]))return close(r.denied)
              party.push({...guest,choice:answer,...(answer==='office'?{passport:documents[guest.subjectId]}:{})})
            }
            if(annualExcess(body,choice,grant.basicVersion,grant.additionalVersion,choice==='office'?travelVersion:undefined,party,choice==='office'?documents[subjects[0]]:undefined)>0){
              setReview(undefined);agree(false);setPage(0);setProblem(guests.length?familyBooking[locale][1]:t.tooLarge);return
            }
          }
          if (action === 'review') {
            if(guests.length){
              // Household preview stays local. Account validates all answers against
              // Operations during explicit authorization before any submit.
              setReview({state:'pending',late:false,full:false,submissionEnabled:false})
              return
            }
            const result = await scheduled.api.review(body, signal)
            signal.throwIfAborted()
            if (result.mode !== mode || result.operationId !== operationId || result.state !== 'pending') return close(r.stale)
            if (grant.remainingMs() <= 0) return resetConsent(true)
            setReview({ state: result.state, late: false, full: false, submissionEnabled: false })
          } else if (action === 'submit' && review) {
            if(protectedAnnual){
              if (!choice || !consent || !/^\d{6}$/.test(code) || !grant.basicVersion || !grant.additionalVersion || mode!=='live') return close(r.denied)
              await directory.authorizeAnnual({...body,mode},choice,grant.basicVersion,grant.additionalVersion,choice==='office'?travelVersion:undefined,code,signal,party,choice==='office'?documents[subjects[0]]:undefined)
              signal.throwIfAborted()
              if (cutoff(event)<=Date.now()) return close(r.stale)
            }
            writing = true
            submitting.current=true
            const result = await scheduled.api.submit(body, signal)
            signal.throwIfAborted()
            close(result.mode === mode && result.state === 'pending' ? r.pending : r.uncertain)
          }
          return
        }
        if (action === 'review') {
          const body = { eventVersion, subjects, ...application }
          const excess = overLimit(body)
          if (excess > 0) return shorten(excess)
          const result = await client.reviewRegistrationForm(eventId, body, signal)
          signal.throwIfAborted()
          if (cutoff(event) <= Date.now() || (needsProfile && result.submissionEnabled !== false)) return close(r.stale)
          if (grant && grant.remainingMs() <= 0) return resetConsent(true)
          if (!['pending', 'confirmed'].includes(result.state) || typeof result.full !== 'boolean' || typeof result.late !== 'boolean') throw new Error()
          setReview(result)
        } else if (submit && review) {
          const body = { eventVersion, subjects, operationId: crypto.randomUUID(), application }
          const excess = overLimit(body)
          if (excess > 0) return shorten(excess)
          writing = true
          const result = await submit(eventId, body, signal)
          signal.throwIfAborted()
          close(result.state === 'pending' || result.state === 'confirmed' ? r[result.state] : r.uncertain)
        }
      })
    } catch (error) {
      if (controller.signal.aborted) return
      const issue = error as { status?: number; question?: string; person?: number }
      if (issue?.status === 413) return shorten()
      if (writing) return close(r.uncertain)
      if (issue?.status === 401 || issue?.status === 403) return close(r.denied)
      if ([404, 409, 410, 412].includes(issue?.status ?? 0)) return close(r.stale)
      if (issue?.status === 422) return locate(issue.person + ':' + issue.question)
      setProblem(action === 'verify' || action === 'consent' ? s.failed : r.failed)
    } finally {
      submitting.current=false
      request.current = null
      setBusy(false)
    }
  }

  const scheduledId = scheduled?.row.eventId
  const beginScheduled = useEffectEvent(() => { void run('find') })
  useEffect(() => {
    if (!scheduledId || people.length) return
    const start = window.setTimeout(beginScheduled, 0)
    return () => window.clearTimeout(start)
  }, [scheduledId, people.length])

  function advance() {
    if (!projected) return
    if (needsProfile && (!grant || grant.remainingMs() <= 0)) return resetConsent(true)
    const invalid = projected.pages[page].fields.find(field => validateWithProfile(field, grant?.available ?? []))
    if (invalid) return locate(invalid.key)
    setProblem('')
    if (page < projected.pages.length - 1) setPage(page + 1)
    else if (needsDocument) setEditingPassport(true)
    else void run('review')
  }

  if (paused || masked) return null
  return <Card className="panel-card settings-card wrap-anywhere">
    <Card.Content className="grid min-w-0 gap-4">
      {router && <DirtyNavigationGuard dirty={dirty} message={leave} saving={savingPassport} />}
      {!scheduled?.direct && <h2 className="text-xl font-semibold">{scheduled ? scheduled.row.title : t.start}</h2>}
      <p>{scheduled ? w.hint : selfService ? m.hint : t.hint}</p>
      {!people.length && !selfService ? <>
        <TextField value={code} onChange={setCode} isDisabled={busy}>
          <Label>{s.code}</Label>
          <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} />
        </TextField>
        <Button isDisabled={busy || !/^\d{6}$/.test(code)} onPress={() => void run('verify')}>{s.unlock}</Button>
      </> : !events ? <>
        {selfService ? <p>{r.participants} · {s.self}</p> : <fieldset disabled={busy}><legend>{r.participants}</legend>
          {people.map(person => <label key={person.subjectId} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={checked.includes(person.subjectId)} onChange={e =>
              setChecked(e.target.checked ? [...checked, person.subjectId] : checked.filter(id => id !== person.subjectId))} />
            {label(person)}
          </label>)}
        </fieldset>}
        {(!scheduled || problem) && <Button isDisabled={busy || (!selfService && !subjects.length)} onPress={() => void run('find')}>{scheduled ? w.retry : t.find}</Button>}
      </> : !event ? <>
        <p>{selected.map(label).join(' / ')}</p>
        {!events.length && <p role="status">{t.empty}</p>}
        {events.map(row => <Button key={row.eventId} onPress={() => setEvent(row)}>
          {row.form.Pages[0].Title} · {row.eventId.slice(0, 8).toUpperCase()}
        </Button>)}
        <Button variant="secondary" onPress={() => setEvents(undefined)}>{r.back}</Button>
      </> : editingPassport && scheduled && directory.binding && partyAllowed && needsDocument ? <>
        <strong>{label(selected[nextDocument])}</strong>
        <RegistrationPassport key={subjects[nextDocument]} manualOnly={nextDocument>0}
          onManual={protectedAnnual?values=>{
            setDocuments(previous=>({...previous,[subjects[nextDocument]]:values}))
            if(nextDocument===0)setTravelVersion(undefined)
          }:undefined}
          onVersion={protectedAnnual && nextDocument===0 ? setTravelVersion:undefined} onSaving={setSavingPassport} owner={owner} subject={subjects[nextDocument]} session={directory.binding} send={send}
          trial={scheduled.row.mode === 'trial'} onReady={ready => {
            if(nextDocument===0)setPassportReady(ready)
            setEditingPassport(false)
          }} />
      </> : needsProfile && !grant ? <>
        <h3 className="font-semibold">{m.title}</h3>
        <p>{s.self} · {event.form.Pages[0].Title} · {event.eventId.slice(0, 8).toUpperCase()}</p>
        <p>{m.detail}</p>
        <ul className="list-inside list-disc">{fields?.map(field => <li key={field}>{m[field]}</li>)}</ul>
        {protectedAnnual && <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={household} disabled={busy || guestIds.length>0} onChange={e=>{setHousehold(e.target.checked);agree(false);setCode('')}}/>
          {copy[0]}
        </label>}
        {expired && <p role="alert">{m.expired}</p>}
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={consent} disabled={busy} onChange={e => { agree(e.target.checked); setCode('') }} />
          {scheduled ? w.agree : m.agree}
        </label>
        {consent && <TextField value={code} onChange={setCode} isDisabled={busy}>
          <Label>{s.code}</Label>
          <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} />
        </TextField>}
        <Button isDisabled={busy || !consent || !/^\d{6}$/.test(code)} onPress={() => void run('consent')}>{m.verify}</Button>
        <Button variant="secondary" isDisabled={busy} onPress={() => {
          if (!dirty || window.confirm(leave)) { if (scheduled) return close(); resetConsent(); setEvent(undefined); setDraft({}); setProblem('') }
        }}>{r.back}</Button>
      </> : scheduled && (missing?.length || (protectedAnnual && (!grant?.basicVersion || !grant.additionalVersion))) ? <>
        <p role="alert">{m.missing} · {missing?.map(field => field.question.Label).join('、')}</p>
        <Link className="underline" to="/profile/member-details" state={{ registrationEvent: scheduled.row.eventId }}>{m.complete}</Link>
        <Button variant="secondary" onPress={() => close()}>{r.back}</Button>
      </> : projected && <>
        {protectedAnnual && grant?.dependents && !review && page===0 && <fieldset disabled={busy}>
          <legend>{grant.dependents.length?copy[1]:copy[2]}</legend>
          {grant.dependents.map(g=><label key={g.subjectId} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={guestIds.includes(g.subjectId)} onChange={e=>{
              selectGuest(g.subjectId,e.target.checked)
            }}/>{guestLabel(g)}
          </label>)}
        </fieldset>}
        <p>{selected.map(label).join(' / ')}</p>
        {review && <div role="status" className="grid gap-2">
          <strong>{t.preview}</strong>
          {!guests.length && <p>{t.expected} · {r[review.state]} {review.late && t.late} {review.full && t.full}</p>}
        </div>}
        {projected.pages.map(({ title, fields }, index) => (review || page === index) && <section key={index} className="grid gap-4">
          <h3 className="font-semibold">{index + 1} / {projected.pages.length} · {title}</h3>
          {fields.map(field => <RegistrationAnswer key={field.key} registrationEvent={scheduled?.row.eventId} field={field} available={grant?.available} memberValues={field.person>0 && guests.length ? {name:guests[field.person-1].name,phone:grant?.values?.phone} : grant?.values} reviewing={!!review}
            scope={field.person < 0 ? t.shared : label(selected[field.person])} disabled={busy} invalid={invalid === field.key}
            change={values => {
              setInvalid('')
              setProblem('')
              const next = project(event.form, subjects.length, { ...draft, [field.key]: values }).draft
              if (!officeTicket(event.form.ID, next) || passportPending(event.form.ID, next)) {
                setPassportReady(false)
                setTravelVersion(undefined)
              }
              if(protectedAnnual)setDocuments(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>{
                const index=subjects.indexOf(id)
                return index>=0 && annualChoice(event.form.ID,next,index)==='office'
              })))
              setDraft(next)
            }} />)}
        </section>)}
        {assisted && passportReady && <p role="status">{selfProfileMessages[locale].travel} ✓</p>}
        {review ? <>
          <Button isDisabled={busy} onPress={() => { agree(false); setCode(''); setReview(undefined); setPage(0) }}>{t.edit}</Button>
          {protectedAnnual && <>
            <label><input type="checkbox" disabled={busy} checked={consent} onChange={e=>{agree(e.target.checked);setCode('')}}/> {authorization[locale]} {guests.length>0 && copy[3]}
              {delegates.length>0 && <span className="block">{familyBooking[locale][0]} {delegates.map(guestLabel).join('、')}</span>}
            </label>
            {consent && <TextField value={code} onChange={setCode} isDisabled={busy}>
              <Label>{s.code}</Label><Input type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={6}/>
            </TextField>}
          </>}
          {(scheduled || submit) && <Button isDisabled={busy || (protectedAnnual && (!consent || !/^\d{6}$/.test(code)))} onPress={() => void run('submit')}>{scheduled ? w.send : r.send}</Button>}
        </> : <div className="flex flex-wrap gap-3">
          <Button variant="secondary" isDisabled={busy} onPress={() => {
            if (page > 0) setPage(page - 1)
            else if (!dirty || window.confirm(leave)) { if (scheduled) return close(); resetConsent(); setEvent(undefined); setDraft({}) }
            setInvalid('')
            setProblem('')
          }}>{page ? r.prev : r.back}</Button>
          <Button isDisabled={busy} onPress={advance}>{page < projected.pages.length - 1 ? r.next :
            passportStep ? selfProfileMessages[locale].travel : t.review}</Button>
        </div>}
      </>}
      {problem && <p className="form-error" role="alert">{problem}</p>}
      {!editingPassport && <Button variant="secondary" isDisabled={busy} onPress={() => { if (!dirty || window.confirm(leave)) close() }}>{t.clear}</Button>}
    </Card.Content>
  </Card>
}
