import { createContext, useCallback, useEffect, useState } from 'react'
import type { FamilyLink } from '@hallelujahhomechurch/account-client'
import type { AccountApi } from './api'
import { memberDeadline } from './member-deadline'

type Snapshot = {
  owner: string
  seen: Set<string>
  active: Map<string, number>
  unread: Set<string>
}

export const FamilyInbox = createContext<ReturnType<typeof useFamilyInbox> | null>(null)

const dialog = '[role="dialog"],[role="alertdialog"],dialog[open]'
export const familyReadBlocked = () => document.hidden || !!document.querySelector(dialog)

// Poll from just one place per page. A modal can contain a partially edited invitation.
export function watchFamilyReads(read: () => void, stop: () => void, interval: number) {
  let suspended = false
  let timer: number | undefined
  const pause = () => {
    suspended = true
    window.clearInterval(timer)
    timer = undefined
    stop()
  }
  const refresh = () => { if (!suspended && !familyReadBlocked()) read() }
  const resume = () => {
    if (document.hidden) return pause()
    suspended = false
    timer ??= window.setInterval(refresh, interval)
    refresh()
  }
  let open = document.querySelector(dialog)
  const observer = new MutationObserver(records => {
    if (open?.isConnected) return
    if (!open && !records.some(record => Array.from(record.addedNodes).some(node =>
      node instanceof Element && (node.matches(dialog) || node.querySelector(dialog))))) return
    const previous = open
    open = document.querySelector(dialog)
    if (previous && !open) refresh()
  })
  observer.observe(document.body, {childList:true, subtree:true})
  window.addEventListener('focus', refresh)
  window.addEventListener('pagehide', pause)
  window.addEventListener('pageshow', resume)
  document.addEventListener('visibilitychange', resume)
  resume()
  return () => {
    stop()
    observer.disconnect()
    window.clearInterval(timer)
    window.removeEventListener('focus', refresh)
    window.removeEventListener('pagehide', pause)
    window.removeEventListener('pageshow', resume)
    document.removeEventListener('visibilitychange', resume)
  }
}

export function useFamilyInbox(owner: string | undefined, client: AccountApi['family'] | undefined, viewing: boolean, memberPage = viewing) {
  const interval = memberPage ? 15_000 : 60_000
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [reader, setReader] = useState<() => void>()
  // Eligibility briefly disappears during foreground checks. Keep only IDs
  // and expiries in memory, scoped to this signed-in account.
  useEffect(() => { setSnapshot(old => old?.owner === owner ? old : undefined) }, [owner])
  const report = useCallback((items?: FamilyLink[]) => {
    if (!owner || !items) return setSnapshot(undefined)
    const active = new Map<string, number>()
    for (const row of items) {
      const expires = row.expiresAt && Date.parse(row.expiresAt)
      if (row.state === 'confirm' && row.linkId && expires && expires > Date.now()) active.set(row.linkId, expires)
    }
    setSnapshot(previous => {
      const old = previous?.owner === owner ? previous : undefined
      const seen = new Set(old?.seen)
      const unread = new Set<string>()
      for (const id of active.keys()) {
        if (old && (!seen.has(id) || old.unread.has(id))) unread.add(id)
        seen.add(id)
      }
      return {owner, seen, unread, active}
    })
  }, [owner])

  useEffect(() => {
    if (!snapshot?.active.size) return
    const expiry = Math.min(...snapshot.active.values())
    const timer = window.setTimeout(() => setSnapshot(current => {
      if (snapshot !== current) return current
      const active = new Map([...current.active].filter(([,time]) => time > Date.now()))
      const unread = new Set([...current.unread].filter(id => active.has(id)))
      return {...current, active, unread}
    }), Math.min(2_147_483_647, expiry - Date.now()))
    return () => window.clearTimeout(timer)
  }, [snapshot])

  useEffect(() => {
    if (!client || !owner || viewing) return
    let active: AbortController | undefined
    const refresh = async () => {
      if (active) return
      const request = new AbortController()
      active = request
      try {
        const {items} = await memberDeadline(request.signal, signal => client.listFamilyLinks(signal))
        if (!request.signal.aborted && !familyReadBlocked()) report(items)
      } catch (error) {
        const status = (error as {status?:number} | null)?.status
        if (!request.signal.aborted && (status === 401 || status === 403)) report()
      } finally { if (active === request) active = undefined }
    }
    return watchFamilyReads(refresh, () => { active?.abort(); active = undefined }, interval)
  }, [client, owner, report, viewing, interval])

  const current = client && snapshot && owner === snapshot.owner ? snapshot : undefined
  const dismiss = useCallback(() => setSnapshot(old => old?.unread.size ? {...old, unread:new Set()} : old), [])
  const openCard = () => {
    dismiss()
    reader?.()
    const card = document.getElementById('family')
    card?.dispatchEvent(new CustomEvent('hhc:open-family', { bubbles: true }))
    card?.scrollIntoView?.({block:'start'})
    card?.focus({preventScroll:true})
  }
  return {
    count: current?.active.size ?? 0, notify: !!current?.unread.size,
    report, setReader, ready: !!reader, dismiss, openCard, interval,
  }
}
