import { useEffect } from 'react'
import { useBlocker } from 'react-router-dom'

export function DirtyNavigationGuard({ dirty, message, saving = false }: { dirty: boolean; message: string; saving?: boolean }) {
  const blocker = useBlocker(dirty || saving)
  useEffect(() => {
    if (blocker.state === 'blocked') {
      if (!saving && window.confirm(message)) blocker.proceed()
      else blocker.reset()
    }
  }, [blocker, message, saving])
  return null
}
