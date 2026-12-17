import type { MemberDetails } from '../lib/member-details'
import type { splitMobile } from '../lib/mobile-number'

export type Draft = {
  owner: string
  session: string
  etag: string | null
  original: MemberDetails
  fields: MemberDetails
  phone: ReturnType<typeof splitMobile>
  pending?: { value: MemberDetails | null; uncertain: boolean }
}

// One route instance, memory only. Expiration also runs on read in case
// background timers were suspended by a mobile browser.
export class MemberDraft {
  private value?: Draft
  private until = 0
  private timer?: ReturnType<typeof setTimeout>
  save(value: Draft) {
    this.clear()
    this.value = value
    this.until = Date.now() + 300_000
    this.timer = setTimeout(() => this.clear(), 300_000)
  }
  clear() {
    clearTimeout(this.timer)
    this.value = undefined
  }
  retainOwner(owner: string) {
    if (this.value?.owner !== owner) this.clear()
  }
  restore(owner: string, session: string | null) {
    if (!session || this.value?.session !== session || this.value.owner !== owner || Date.now() >= this.until)
      this.clear()
    return this.value
  }
}
