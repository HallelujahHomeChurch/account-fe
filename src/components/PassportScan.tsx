import { useEffect, useState } from 'react'
import { scanCopy } from '../i18n/passport-scan'
import { useLocale } from '../i18n/locale-context'
import { memberDeadline } from '../lib/member-deadline'
import type { PassportReading } from '../lib/passport-mrz'

type Scan = { file: File; result: PassportReading | 'failed' | 'done' }

export function PassportScan({file,apply,disabled}:{
  file:File; apply:(reading:PassportReading)=>void; disabled:boolean
}) {
  const {locale} = useLocale()
  const [,loading,failed,done,waiting] = scanCopy[locale]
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

  // Use the current editor, including any edits made while OCR was running.
  useEffect(()=>{
    if (disabled || !result || typeof result === 'string') return
    apply(result)
    setScan({file,result:'done'})
  },[apply,disabled,file,result])

  return <p role="status" aria-busy={!result}>
    {!result ? loading : result === 'done' ? done : result === 'failed' ? failed : waiting}
  </p>
}
