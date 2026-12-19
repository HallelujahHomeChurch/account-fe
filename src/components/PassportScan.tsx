import { scanCopy } from '../i18n/passport-scan'
import { sectionMessages } from '../i18n/sections'
import { Button } from '@hallelujahhomechurch/ui'
import { useEffect, useState } from 'react'
import { useLocale } from '../i18n/locale-context'
import { memberDetailsMessages } from '../i18n/member-details'
import { memberCardMessages } from '../i18n/member-cards'
import { memberDeadline } from '../lib/member-deadline'
import type { PassportReading } from '../lib/passport-mrz'

export function PassportScan({file,apply,disabled}:{
  file:File; apply:(reading:PassportReading)=>void; disabled:boolean
}) {
  const {locale} = useLocale()
  const [,loading,failed,review,fill,done] = scanCopy[locale]
  const cards = memberCardMessages[locale]
  const m = memberDetailsMessages[locale]
  const [result,setResult] = useState<PassportReading|'failed'|'done'>()
  useEffect(()=>{
    const request = new AbortController()
    void memberDeadline(request.signal,async signal=>{
      const { scanPassport } = await import('../lib/passport-scan')
      return scanPassport(file,signal)
    }).then(reading=>{
      if (!request.signal.aborted) setResult(reading ?? 'failed')
    }).catch(()=>{ if (!request.signal.aborted) setResult('failed') })
    return ()=> request.abort()
  },[file])
  if (!result || typeof result === 'string') return <p role="status" aria-busy={!result}>
    {!result ? loading : result === 'done' ? done : failed}
  </p>
  const country = new Intl.DisplayNames([locale],{type:'region'})
  return <div className="grid gap-2 wrap-anywhere" data-sentry-block="" aria-live="polite">
    <p>{review}</p>
    <dl className="grid gap-1 text-sm">
      {[[cards.passportName,result.family+', '+result.given],[sectionMessages[locale].passportNumber,result.number],
        [cards.expiry,result.expiry],[sectionMessages[locale].nationality,result.nationality && country.of(result.nationality)],
        [cards.issuer,result.issuer && country.of(result.issuer)],[cards.birth,result.birth],
        [m.gender,result.gender && m[result.gender]]].map(([label,value])=>value &&
          <div key={label} className="flex flex-wrap justify-between gap-x-2">
            <dt>{label}</dt><dd><bdi>{value}</bdi></dd>
          </div>)}
    </dl>
    <Button variant="secondary" isDisabled={disabled} onPress={()=>{apply(result);setResult('done')}}>{fill}</Button>
  </div>
}
