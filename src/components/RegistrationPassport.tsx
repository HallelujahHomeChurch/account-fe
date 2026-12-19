import { registrationMessages } from '../i18n/registrations'
import { memberDetailsMessages } from '../i18n/member-details'
import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@hallelujahhomechurch/ui'
import { useLocale } from '../i18n/locale-context'
import { sectionMessages } from '../i18n/sections'
import { selfProfileMessages } from '../i18n/self-profile'
import { MemberSectionClient, type MemberTransportFetch } from '../lib/member-details'
import { memberDeadline } from '../lib/member-deadline'

const copy = {
  'zh-Hant':['帶入或填寫我的護照資料','變更會儲存到會員中心，取消報名仍會保留。辦公室取得資料前須另行授權。','僅用假資料試填，不讀取或儲存護照資料。','確認護照資料','儲存至會員中心並確認'],
  'zh-Hans':['带入或填写我的护照资料','变更将保存至会员中心，取消报名仍会保留。办公室取得资料前须另行授权。','仅用模拟资料试填，不读取或保存护照资料。','确认护照资料','保存至会员中心并确认'],
  en:['Load or enter my passport details','Changes stay in your profile even after cancellation. Sharing with staff requires separate authorization.','Use sample data only. No passport details are retrieved or saved.','Confirm passport details','Save to my profile and confirm'],
  ja:['旅券情報を読み込む・入力する','変更は申込取消後も会員情報に残ります。事務局への共有には別途同意が必要です。','架空の情報のみ入力してください。旅券情報の取得・保存は行いません。','旅券情報を確認','会員情報に保存して確認'],
  ko:['여권 정보 불러오기 또는 입력','변경 사항은 신청 취소 후에도 회원 정보에 남습니다. 사무실과 공유하려면 별도 동의가 필요합니다.','가상 정보만 입력하세요. 여권 정보를 읽거나 저장하지 않습니다.','여권 정보 확인','회원 정보에 저장하고 확인'],
}
const mainFields = ['passportFamilyName','passportGivenName','passportNumber','passportExpiry'] as const
const manualCopy = {
  'zh-Hant':'僅用於本場訂票，不更新會員資料',
  'zh-Hans':'仅用于本场订票，不更新会员资料',
  en:'Use for this event only, without updating the profile',
  ja:'この行事の予約だけに使用し、会員情報を更新しない',
  ko:'이 행사 예약에만 사용하고 회원 정보를 변경하지 않음',
}
type Props = { manualOnly?:boolean; onManual?:(values:Record<string,string>)=>void; onVersion?:(version:string)=>void; onSaving:(saving:boolean)=>void; owner:string; subject:string; session:string; send:MemberTransportFetch; trial:boolean; onReady:(ready:boolean)=>void }

export function RegistrationPassport({ manualOnly, onManual, onVersion, onSaving, owner, subject, session, send, trial, onReady }: Props) {
  const fields = onVersion || onManual ? [...mainFields, 'nationality', 'issuingCountry'] as const : mainFields
  const {locale} = useLocale()
  const t = sectionMessages[locale]
  const [load,notice,sample,confirm,save] = copy[locale]
  const [editor,setEditor] = useState<{client:MemberSectionClient; values:Record<string,string>; etag:string|null}>()
  const [values,setValues] = useState<Record<string,string>>({})
  const [busy,setBusy] = useState(false)
  const [done,setDone] = useState(false)
  const [error,setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useLayoutEffect(()=>()=>request.current?.abort(),[])
  const changes = Object.fromEntries(fields.filter(k=>values[k]?.trim() !== editor?.values[k]).map(k=>[k,values[k]?.trim()]))
  const changed = Object.keys(changes).length > 0
  const complete = fields.every(k=>values[k]?.trim()) && /^\d{4}-\d{2}-\d{2}$/.test(values.passportExpiry ?? '')
  const pending = editor?.client.hasPendingWrite
  async function act(manual=false) {
    if (request.current || done || ((trial || editor) && !complete)) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      if (manual && !trial && onManual && complete && !pending) {
        onManual(Object.fromEntries(fields.map(k=>[k,values[k].trim()])))
        setValues({})
        setEditor(undefined)
        setDone(true)
        onReady(true)
        return
      }
      if (manualOnly) return
      if (!trial && !editor) {
        const client = new MemberSectionClient(send, owner, { purpose:'member_edit',subjectId:subject,section:'travel' }, session)
        const result = await memberDeadline(controller.signal, signal=>client.read(fields,signal,null))
        controller.signal.throwIfAborted()
        if (client.binding !== session) throw new Error('session')
        setEditor({client,...result})
        setValues(result.values)
        return
      }
      let version = editor?.etag?.slice(1,-1)
      if (!trial && editor && changed) {
        onSaving(true)
        const saved = await memberDeadline(controller.signal, signal=>pending ? editor.client.reconcile(signal,null) :
          editor.client.patch(changes,editor.etag,signal,null))
        controller.signal.throwIfAborted()
        version = saved?.version
      }
      if (onVersion) {
        if (!version || trial) throw new Error('version')
        onVersion(version)
      }
      setValues({})
      setEditor(undefined)
      setDone(true)
      onReady(true)
    } catch {
      if (controller.signal.aborted) return
      if (editor?.client.hasPendingWrite) setError(t.uncertain)
      else {
        setError(editor ? selfProfileMessages[locale].changed : t.failed)
        setEditor(undefined)
        setValues({})
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) { onSaving(!!onManual && !!editor?.client.hasPendingWrite); setBusy(false) }
    }
  }
  return <fieldset data-sentry-block data-sentry-mask className="grid min-w-0 gap-3">
    <legend>{t.travel}</legend>
    {done ? <p role="status">{confirm} ✓</p> : <>
      <p>{trial ? sample : manualOnly ? manualCopy[locale] : notice}</p>
      {(trial || editor || manualOnly) && fields.map(k=><label key={k} className="grid min-w-0 gap-1">{t[k]}
        <input autoComplete="off" spellCheck={false} required disabled={busy || pending} className="min-w-0 w-full rounded-lg border p-2"
          type={k==='passportExpiry'?'date':'text'} maxLength={k==='passportNumber'?64:k==='nationality'||k==='issuingCountry'?96:128}
          value={values[k] ?? ''} onChange={e=>setValues({...values,[k]:e.target.value})}/>
      </label>)}
      {error && <p role="alert">{error}</p>}
      {!trial && onManual && (manualOnly || (editor && changed)) && !pending &&
        <Button isDisabled={busy || !complete} onPress={()=>void act(true)}>{manualOnly ? confirm : manualCopy[locale]}</Button>}
      {!manualOnly && <Button isDisabled={busy || (!!editor || trial) && !complete} onPress={()=>void act()}>
        {pending ? t.reconcile : trial ? confirm : !editor ? load : changed ? save : confirm}
      </Button>}
      <Button variant="secondary" isDisabled={busy} onPress={()=>{
        if (pending ? window.confirm(t.uncertain) : !changed || !Object.keys(values).length || window.confirm(memberDetailsMessages[locale].leave)) onReady(false)
      }}>{registrationMessages[locale].back}</Button>
    </>}
  </fieldset>
}
