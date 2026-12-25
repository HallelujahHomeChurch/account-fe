import { useEffect, useState } from 'react'
import { Button, passportCountryName } from '@hallelujahhomechurch/ui'
import { memberCardMessages } from '../i18n/member-cards'
import { memberDetailsMessages } from '../i18n/member-details'
import { sectionMessages } from '../i18n/sections'
import { scanCopy, scanReviewCopy } from '../i18n/passport-scan'
import { useLocale } from '../i18n/locale-context'
import { memberDeadline } from '../lib/member-deadline'
import type { PassportReading } from '../lib/passport-mrz'

type Scan = { file: File; result: PassportReading | 'failed' | 'done' | 'skipped' }

export function PassportScan({file,apply,disabled}:{
  file:File; apply:(reading:PassportReading)=>void; disabled:boolean
}) {
  const {locale} = useLocale()
  const [,loading,failed,done,waiting] = scanCopy[locale]
  const [review,applyCopy,skip] = scanReviewCopy[locale]
  const labels = memberCardMessages[locale]
  const sections = sectionMessages[locale]
  const member = memberDetailsMessages[locale]
  const [scan,setScan] = useState<Scan>()
  const result = scan?.file === file ? scan.result : undefined

  useEffect(()=>{
    const request = new AbortController()
    void memberDeadline(request.signal,async signal=>{
      const { scanPassport } = await import('../lib/passport-scan')
      return scanPassport(file,signal)
    }).then(reading=>{
      if (!request.signal.aborted) setScan({file,result:reading ?? 'failed'})
    }).catch(()=>{ if (!request.signal.aborted) setScan({file,result:'failed'}) })
    return ()=> request.abort()
  },[file])

  const scanState = !result ? 'loading' : result === 'done' ? 'done' : result === 'failed' ? 'failed' : 'waiting'
  return <div className="grid gap-2">
    <p role="status" aria-busy={!result} className={result === 'skipped' ? undefined : 'member-scan-status'} data-state={scanState}>
      {!result ? loading : result === 'done' ? done : result === 'skipped' ? '' :
        result === 'failed' ? failed : disabled ? waiting : review}
    </p>
    {result && typeof result !== 'string' && !disabled && <div data-sentry-block="" data-sentry-mask="" className="member-sync-card">
      <dl className="grid gap-1 break-words sm:grid-cols-2 m-0">
        {[
          [labels.passportFamilyName,result.family],
          [labels.passportGivenName,result.given],
          [sections.passportNumber,result.number],
          [labels.expiry,result.expiry],
          [sections.nationality,result.nationality && passportCountryName(locale,result.nationality)],
          [labels.issuer,result.issuer && passportCountryName(locale,result.issuer)],
          [labels.birth,result.birth],
          [member.gender,result.gender && member[result.gender]],
        ].map(([label,value]) => value && <div key={label}><dt className="text-xs text-[var(--color-muted)]">{label}</dt><dd className="m-0 text-sm font-medium">{value}</dd></div>)}
      </dl>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button onPress={() => {apply(result);setScan({file,result:'done'})}}>{applyCopy}</Button>
        <Button variant="ghost" onPress={() => setScan({file,result:'skipped'})}>{skip}</Button>
      </div>
    </div>}
  </div>
}
