import { useLayoutEffect, useState } from 'react'

type Slots = {
  member: 'details' | 'sections' | null
  family: 'review' | 'family' | null
}

// Remember only the shape of this account's last settled navigation.
// Never use these positions to grant access, render data or enable links.
export function useMemberSlots(owner: string | undefined, checking: boolean, {member, family}: Slots) {
  const [last, setLast] = useState<(Slots & {owner: string}) | null>(null)
  useLayoutEffect(() => {
    if (!owner) setLast(null)
    else if (!checking) setLast({owner, member, family})
  }, [owner, checking, member, family])
  if (!checking) return {member, family}
  if (last && last.owner === owner) return last
  return {member: 'details' as const, family: null}
}
