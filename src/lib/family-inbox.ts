import { createContext, useCallback, useEffect, useState } from 'react'
import type { AccountApi } from './api'
import { memberDeadline } from './member-deadline'

export const FamilyCount = createContext<(count:number)=>void>(()=>{})

export function useFamilyInbox(owner:string|undefined, client:AccountApi['family']|undefined, viewing:boolean) {
  const [snapshot,setSnapshot] = useState<{owner?:string;count:number}>()
  const report = useCallback((count:number)=>setSnapshot({owner,count}),[owner])
  useEffect(()=>{
    if (!client || !owner) { setSnapshot(undefined); return }
    // The family card supplies its own count on the detail route.
    if (viewing) return
    let active:AbortController|undefined
    const refresh = async()=>{
      if (active || document.hidden) return
      const request = new AbortController()
      active = request
      try {
        const {items} = await memberDeadline(request.signal,signal=>client.listFamilyLinks(signal))
        if (!request.signal.aborted) report(items.filter(row=>row.state==='confirm' && !!row.expiresAt && Date.parse(row.expiresAt)>Date.now()).length)
      } catch {
        if (!request.signal.aborted) report(0)
      } finally {active=undefined}
    }
    void refresh()
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('pageshow',refresh)
    const timer = window.setInterval(refresh,60_000)
    return ()=>{
      active?.abort()
      document.removeEventListener('visibilitychange',refresh)
      window.removeEventListener('pageshow',refresh)
      window.clearInterval(timer)
    }
  },[client,owner,report,viewing])
  return {count: client && snapshot && owner===snapshot.owner ? snapshot.count : 0,report}
}
