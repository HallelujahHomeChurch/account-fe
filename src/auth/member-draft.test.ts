import {it,expect,vi,afterEach} from 'vitest'
import {MemberDraft,type Draft} from './member-draft'
afterEach(()=>vi.useRealTimers())
it('discards a suspended draft on timeout, owner change, or session replacement',()=>{
 vi.useFakeTimers()
 const fields={familyName:null,givenName:null,gender:null,identityDocument:null,mobile:null}
 const draft:Draft={owner:'owner',session:'first',etag:null,fields,original:fields,phone:{raw:'09012345678',region:'JP'}}
 const store=new MemberDraft()
 for(const invalidate of [()=>{store.suspend();vi.advanceTimersByTime(90000)},()=>store.retainOwner('other'),()=>store.restore('owner','other')]){
   store.save(draft)
   expect(store.restore('owner','first')).toBe(draft)
   invalidate()
   expect(store.restore('owner','first')).toBeUndefined()
 }
})
