import { memberDeadline } from '../lib/member-deadline'
import { useEffect, useRef, useState, useEffectEvent } from 'react'
import { useAuth } from './auth-context'
import { useAuthCapabilitiesState } from './use-auth-capabilities'
import { hasProductAdminAccess, subscribeToProductAccessRefresh } from '../lib/product-account-menu'

type Status = 'checking' | 'allowed' | 'denied' | 'unavailable' | 'signedOut'
type Access = { owner: string; eligible: boolean; scopedAdmin: boolean; failed?: boolean }
export function useMemberAccess(owner: string | undefined, enabled: boolean, memberRoute: boolean) {
  const { api, operationsApi } = useAuth()
  const { capabilities, error, retry: reload } = useAuthCapabilitiesState(enabled, true)
  // Sending requires current membership, independently of editor and staff roles.
  const [transferOwner, setTransferOwner] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [access, setAccess] = useState<Access | null>(null)
  const [key, setKey] = useState<{ access: Access; status: Status } | null>(null)
  const current = owner && access?.owner === owner ? access : null
  const visibleSession = useRef<((signal: AbortSignal) => Promise<boolean>) | null>(null)
  const activeEditor = useEffectEvent(() => current?.eligible && key?.access === current && key.status === 'allowed'
    ? { verify: visibleSession.current, scopedAdmin: current.scopedAdmin } : null)
  const onMemberRoute = useEffectEvent(() => memberRoute)
  const rollout = capabilities?.memberDetailsEnabled === true

  useEffect(() => {
    setAccess(null)
    setTransferOwner(undefined)
    if (!enabled || !owner || !operationsApi.getMyAccess) return
    function updateMembership(id: string | undefined) {
      setTransferOwner(typeof id === 'string' && id.trim() ? owner : undefined)
    }
    let request: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    function stop() {
      request?.abort()
      clearTimeout(timer)
    }
    const check = () => {
      const controller = new AbortController()
      request = controller
      void memberDeadline(controller.signal, (signal) => operationsApi.getMyAccess(signal))
        .then((snapshot) => {
          if (controller.signal.aborted) return
          updateMembership(snapshot.churchMembership?.membershipId)
          setAccess({
            owner,
            eligible: snapshot.memberDetailsEligible === true,
            scopedAdmin: hasProductAdminAccess([], snapshot),
          })
        })
        .catch(() => {
          if (!controller.signal.aborted) setAccess({ owner, eligible: false, scopedAdmin: false, failed: true })
        })
    }
    const suspend = () => {
      stop()
      setTransferOwner(undefined)
      setAccess(null)
    }
    const refresh = (reason: 'focus' | 'resume') => {
      // A window can regain focus without ever being hidden (e.g. a file picker).
      // Only an already visible self editor may keep its layout during this check.
      const editor = reason === 'focus' && !document.hidden ? activeEditor() : null
      const verify = editor?.verify
      if (verify && editor) {
        stop()
        setTransferOwner(undefined)
        const controller = new AbortController()
        request = controller
        void memberDeadline(controller.signal, async signal => {
          const access = await operationsApi.getMyAccess(signal)
          const valid = access.memberDetailsEligible === true &&
            hasProductAdminAccess([], access) === editor.scopedAdmin && await verify(signal)
          if (valid && !signal.aborted) updateMembership(access.churchMembership?.membershipId)
          return valid
        }).catch(() => false).then(valid => {
          if (controller.signal.aborted) return
          if (!valid || visibleSession.current !== verify) refresh('resume')
        })
        return
      }
      suspend()
      if (document.visibilityState === 'hidden') return
      if (onMemberRoute()) timer = setTimeout(check, 60)
      else check()
    }
    const hide = () => {
      if (document.visibilityState === 'hidden') suspend()
    }
    check()
    const unsubscribe = subscribeToProductAccessRefresh(refresh)
    window.addEventListener('pagehide', suspend)
    document.addEventListener('visibilitychange', hide)
    return () => {
      stop()
      unsubscribe()
      window.removeEventListener('pagehide', suspend)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [operationsApi, owner, enabled, attempt])

  useEffect(() => {
    if (!current?.eligible || !rollout) return
    const controller = new AbortController()
    const authorize = async () => {
      let status: Status = 'unavailable'
      try {
        const response = await memberDeadline(controller.signal, async (signal) =>
          api.memberTransportFetch?.('/member-details/transport-key', {
            method: 'GET',
            signal,
            cache: 'no-store',
          }),
        )
        if (response?.ok) status = 'allowed'
        else if (response?.status === 403) status = 'denied'
        else if (response?.status === 401) status = 'signedOut'
      } catch {
        /* No access while the dependency is unavailable. */
      }
      if (!controller.signal.aborted) setKey({ access: current, status })
    }
    void authorize()
    return () => controller.abort()
  }, [api, current, rollout])

  function resolveStatus(): Status {
    if (!owner) return 'signedOut'
    if (error) return 'unavailable'
    if (!capabilities) return 'checking'
    if (!rollout) return 'denied'
    if (!current) return 'checking'
    if (current.failed) return 'unavailable'
    if (!current.eligible) return 'denied'
    return key?.access === current ? key.status : 'checking'
  }
  const status = resolveStatus()
  return {
    capabilities,
    transferAllowed: !!current && !current.failed && owner === transferOwner,
    visibleSession,
    status,
    current,
    retry: () => {
      setAccess(null)
      if (error) reload()
      setAttempt((value) => value + 1)
    },
  }
}
