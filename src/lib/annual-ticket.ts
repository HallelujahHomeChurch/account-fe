import type { Draft } from './registration-form'

// Immutable identifiers from the annual template. Never infer document access
// from a translated question or option label.
export function officeTicket(id: string, draft: Draft) {
  const choice = draft['0:0b362ae9-b152-4a93-ba38-569d04ce0dd6']
  return id === '3d487a41-0ad0-4264-84cc-634274037b16' &&
    choice?.length === 1 && choice[0] === 'b1d58d80-b1d7-4066-83e5-1f7d2d4d5500'
}

export function passportPending(id: string, draft: Draft) {
  const answer = draft['0:e86794ff-e38f-48db-8991-bfc3909b4ff7']
  return officeTicket(id, draft) && answer?.length === 1 && answer[0] === 'fce53fa8-e222-4c59-801f-fca601f4aaa4'
}
