import { Link } from 'react-router-dom'
import { Button } from '@hallelujahhomechurch/ui'
import { useEffect, useRef, useState } from 'react'
import { useLocale } from '../i18n/locale-context'
import { sectionMessages } from '../i18n/sections'
import { windowMessages } from '../i18n/registration-window'
import { MemberSubjectClient, type AnnualTicketStatus, type MemberTransportFetch } from '../lib/member-details'
import { RegistrationPassport } from './RegistrationPassport'

const labels = {
  'zh-Hant': ['待補件', '待同工核對', '已核對', '補護照資料', '更新護照資料', '我委託辦公室使用本次確認的護照資料代訂本場國際機票。證件與聯絡快照保留至活動結束後 30 天。', '確認授權並送出', '補件已截止', '無法確認補件狀態，請重新查詢原報名。'],
  'zh-Hans': ['待补件', '待同工核对', '已核对', '补护照资料', '更新护照资料', '我委托办公室使用本次确认的护照资料代订本场国际机票。证件与联系快照保留至活动结束后 30 天。', '确认授权并提交', '补件已截止', '无法确认补件状态，请重新查询原报名。'],
  en: ['Passport needed', 'Awaiting staff review', 'Verified', 'Add passport details', 'Update passport details', 'I authorize the office to use these passport details to book the named participant’s international flight for this event. Passport and contact snapshots are kept until 30 days after the event.', 'Authorize and submit', 'The document deadline has passed', 'Unable to confirm the update. Check the original registration again.'],
  ja: ['旅券情報待ち', '担当者の確認待ち', '確認済み', '旅券情報を追加', '旅券情報を更新', 'この行事の国際航空券の予約を事務局に委託し、確認した旅券情報の使用に同意します。旅券と連絡先の記録は行事終了後30日まで保存されます。', '同意して送信', '追加受付は終了しました', '元の申込で受付状況を再確認してください。'],
  ko: ['여권 정보 필요', '담당자 확인 대기', '확인 완료', '여권 정보 추가', '여권 정보 변경', '이 행사의 국제선 항공권 예약을 위해 사무실에서 확인한 여권 정보를 사용하는 데 동의합니다. 여권 및 연락처 기록은 행사 종료 후 30일까지 보관됩니다.', '동의하고 제출', '추가 제출 마감', '기존 신청에서 제출 상태를 다시 확인하세요.'],
}

const clearLabel = {'zh-Hant':'取消並清除','zh-Hans':'取消并清除',en:'Cancel and clear',ja:'キャンセルして消去',ko:'취소 및 삭제'}
const manualLabel = {'zh-Hant':'直接手填，僅用於本場','zh-Hans':'直接手填，仅用于本场',en:'Enter manually for this event only',ja:'この行事のために手入力',ko:'이 행사에만 직접 입력'}
type Props = { dependent?:string; owner: string; send: MemberTransportFetch; eventId: string; entryId: string; hasAuthenticator?: boolean; checking?: boolean }
type Loaded = { client: MemberSubjectClient; subject: string; status: AnnualTicketStatus }

export function AnnualTicket({ dependent, owner, send, eventId, entryId, hasAuthenticator, checking }: Props) {
  const { locale, messages } = useLocale()
  const [missing, review, ready, add, change, consent, submit, closed, error] = labels[locale]
  const [data, setData] = useState<Loaded>()
  const [editing, edit] = useState(false)
  const [blank, setBlank] = useState(false)
  const [manual, setManual] = useState<Record<string,string>>()
  const [travel, setTravel] = useState('')
  const [agreed, agree] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, fail] = useState(false)
  const [attempt, retry] = useState(0)
  const [expired, expire] = useState(false)
  const allowed = !!data && !expired && hasAuthenticator !== false && Date.parse(data.status.until) > Date.now()
  const writing = useRef(false)
  const posting = useRef<AbortController | null>(null)
  function clear() {
    writing.current = false
    setBusy(false)
    edit(false)
    agree(false)
    setCode('')
    setTravel('')
    setManual(undefined)
    setBlank(false)
  }
  useEffect(() => {
    clear()
    setBusy(false)
    fail(false)
    setData(undefined)
    posting.current = null
    const controller = new AbortController()
    const { signal } = controller
    const client = new MemberSubjectClient(send, owner)
    async function load() {
      const [person] = await client.registrationSubjects(signal)
      const status = dependent ? await client.annualTicket(eventId, entryId, signal, undefined, dependent) : await client.annualTicket(eventId, entryId, signal)
      if (!signal.aborted) setData({ client, subject: person.subjectId, status })
    }
    void load().catch(() => { if (!signal.aborted) fail(true) })
    return () => { controller.abort(); posting.current?.abort() }
  }, [owner, send, eventId, entryId, attempt, dependent])
  useEffect(() => {
    expire(false)
    if (!data) return
    let timer: number
    function check(until: number) {
      const gap = until - Date.now()
      if (gap <= 0) { expire(true); clear(); return }
      timer = window.setTimeout(() => check(until), Math.min(2147483647, gap))
    }
    check(Date.parse(data.status.until))
    return () => window.clearTimeout(timer)
  }, [data])
  useEffect(() => { if (hasAuthenticator === false) clear() }, [hasAuthenticator])
  useEffect(() => {
    if (!editing) return
    function leave(event:Event){
      if (writing.current || posting.current) { event.preventDefault(); return }
      clear()
    }
    window.addEventListener('pagehide',leave)
    window.addEventListener('annual-ticket-edit',leave)
    return () => {
      window.removeEventListener('pagehide',leave)
      window.removeEventListener('annual-ticket-edit',leave)
    }
  },[editing])
  function begin(manualOnly:boolean) {
    if (!window.dispatchEvent(new Event('annual-ticket-edit',{cancelable:true}))) return
    setBlank(manualOnly)
    edit(true)
  }
  async function save() {
    if (!data || !allowed || Date.parse(data.status.until) <= Date.now() || posting.current || busy || checking || !agreed || (!travel && !manual) || !/^\d{6}$/.test(code)) return
    const controller = new AbortController()
    posting.current = controller
    setBusy(true)
    setCode('')
    try {
      const status = await data.client.annualTicket(eventId, entryId, controller.signal,
        { revision: data.status.revision, code, delegateToOffice: true, ...(manual ? {passport:manual} : {travelVersion:travel}) }, ...(dependent ? [dependent] : []))
      if (!controller.signal.aborted) setData({ ...data, status })
    } catch {
      if (!controller.signal.aborted) { setData(undefined); fail(true) }
    } finally {
      if (posting.current === controller) posting.current = null
      if (!controller.signal.aborted) { clear(); setBusy(false) }
    }
  }
  if (failed) return <p role="alert">{error} <Button onPress={() => { fail(false); retry(n => n + 1) }}>{windowMessages[locale].retry}</Button></p>
  if (!data || !data.client.binding) return null
  const state = data.status.state
  return <div data-sentry-block data-sentry-mask className="grid min-w-0 gap-3">
    {data.status.participant && <strong>{data.status.participant}</strong>}
    <strong role="status">{({ missing, review, ready })[state]}</strong>
    {expired || Date.parse(data.status.until) <= Date.now() ? <p>{closed}</p> : hasAuthenticator === false ? <p>{windowMessages[locale].mfa}{' '}
        <Link className="underline" to="/security#mfa" state={{ registrationEvent: eventId }}>{messages.security.enableMfa}</Link></p> :
      !editing ? <>
        <Button isDisabled={checking} onPress={() => begin(!!dependent)}>{state === 'missing' ? add : change}</Button>
        {!dependent && <Button variant="secondary" isDisabled={checking} onPress={() => begin(true)}>{manualLabel[locale]}</Button>}
      </> :
        <RegistrationPassport owner={owner} send={send} subject={data.subject} session={data.client.binding} trial={false}
          onSaving={value => { writing.current=value; setBusy(value) }} onReady={ok => { if (!ok) clear() }} manualOnly={blank} onManual={setManual} onVersion={blank ? undefined : setTravel} />}
    {allowed && editing && (travel || manual) && <>
      <label><input type="checkbox" checked={agreed} disabled={busy} onChange={e => { agree(e.target.checked); setCode('') }} /> {data.status.participant && <strong>{data.status.participant} </strong>}{consent}</label>
      {agreed && <label className="grid gap-1">{sectionMessages[locale].code}
        <input className="rounded-lg border p-2" autoComplete="one-time-code" inputMode="numeric" maxLength={6}
          disabled={busy} value={code} onChange={e => setCode(e.target.value)} /></label>}
      <Button isDisabled={checking || busy || !agreed || !/^\d{6}$/.test(code)} onPress={() => void save()}>{submit}</Button>
      <Button variant="secondary" isDisabled={busy} onPress={clear}>{clearLabel[locale]}</Button>
    </>}
  </div>
}
