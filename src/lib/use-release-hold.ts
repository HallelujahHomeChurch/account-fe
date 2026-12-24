import { useLayoutEffect } from 'react'
import { holdReleaseRefresh } from './release-refresh'

export function useReleaseHold(blocked: boolean) {
  useLayoutEffect(() => blocked ? holdReleaseRefresh() : undefined, [blocked])
}
