import type { Draft } from './registration-form'

// Immutable identifiers from the annual template. Never infer document access
// from a translated question or option label.
export function officeTicket(id: string, draft: Draft, index=0) {
  const choice = draft[index+':0b362ae9-b152-4a93-ba38-569d04ce0dd6']
  return id === '3d487a41-0ad0-4264-84cc-634274037b16' &&
    choice?.length === 1 && choice[0] === 'b1d58d80-b1d7-4066-83e5-1f7d2d4d5500'
}

export function passportPending(id: string, draft: Draft, index=0) {
  const answer = draft[index+':e86794ff-e38f-48db-8991-bfc3909b4ff7']
  return officeTicket(id, draft,index) && answer?.length === 1 && ['fce53fa8-e222-4c59-801f-fca601f4aaa4','7c12965c-8e8d-4e35-aabc-e32f050ed27e'].includes(answer[0])
}

export function annualChoice(id:string,draft:Draft,index=0) {
  if(id!=='3d487a41-0ad0-4264-84cc-634274037b16') return
  if(officeTicket(id,draft,index)) return passportPending(id,draft,index) ? 'pending' : 'office'
  const answer=draft[index+':0b362ae9-b152-4a93-ba38-569d04ce0dd6']
  if(answer?.length!==1) return
  if(answer[0]==='6559dfe3-5a43-4388-8f73-c40530c110af') return 'independent'
  if(answer[0]==='55bdbfd1-d9a5-4fde-b8ea-5740773cdb3f') return 'contact'
}
