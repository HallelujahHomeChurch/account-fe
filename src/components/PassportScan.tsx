import { useEffect, useState } from 'react'
import { passportCountryName } from '@hallelujahhomechurch/ui'
import { PassportScanReview } from '@hallelujahhomechurch/ui/passport'
import { memberCardMessages } from '../i18n/member-cards'
import { memberDetailsMessages } from '../i18n/member-details'
import { sectionMessages } from '../i18n/sections'
import { lightingCopy, scanCopy, scanReviewCopy } from '../i18n/passport-scan'
import { useLocale } from '../i18n/locale-context'
import { memberDeadline } from '../lib/member-deadline'
import type { PassportLighting } from '@hallelujahhomechurch/passport-scanner'
import type { PassportReading } from '../lib/passport-scan'

type Scan = { file: File; result: PassportReading | PassportLighting | 'failed' | 'done' | 'skipped' }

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
    let failure: PassportLighting | 'failed' = 'failed'
    void memberDeadline(request.signal,async signal=>{
      const { scanPassport } = await import('../lib/passport-scan')
      return scanPassport(file,signal,issue => { failure = issue })
    }).then(reading=>{
      if (!request.signal.aborted) setScan({file,result:reading ?? failure})
    }).catch(()=>{ if (!request.signal.aborted) setScan({file,result:'failed'}) })
    return ()=> request.abort()
  },[file])

  const failure = result === 'failed' ? failed :
    result === 'glare' || result === 'shadow' ? lightingCopy[locale][result] : undefined
  const scanState = !result ? 'loading' : result === 'done' ? 'done' : failure ? 'failed' : 'waiting'
  return <div className="grid gap-2">
    <p role="status" className={result === 'skipped' ? undefined : 'member-scan-status'} data-state={scanState}>
      {!result ? <span className="flex items-center gap-2 font-semibold">
        <span aria-hidden="true" className="size-4 shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />
        {loading}
      </span> : result === 'done' ? done : result === 'skipped' ? '' :
        failure ?? (disabled ? waiting : review)}
    </p>
    {result && typeof result !== 'string' && !disabled && <PassportScanReview
      rows={[
        { label: labels.passportFamilyName, value: result.family },
        { label: labels.passportGivenName, value: result.given },
        { label: sections.passportNumber, value: result.number },
        { label: labels.expiry, value: result.expiry },
        { label: sections.nationality, value: result.nationality && passportCountryName(locale,result.nationality) },
        { label: labels.issuer, value: result.issuer && passportCountryName(locale,result.issuer) },
        { label: labels.birth, value: result.birth },
        { label: member.gender, value: result.gender && member[result.gender] },
      ]}
      applyLabel={applyCopy} skipLabel={skip}
      onApply={() => { apply(result); setScan({file,result:'done'}) }}
      onSkip={() => setScan({file,result:'skipped'})} />}
  </div>
}
