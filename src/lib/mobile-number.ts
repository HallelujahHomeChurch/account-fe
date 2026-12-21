import { phoneDraft, resolvePhone, type PhoneDraft } from '@hallelujahhomechurch/ui'

export const splitMobile = phoneDraft

// Invalid text stays in the editor for correction. Only validated changes reach a write.
export function normalizeMobile(raw: string, region: PhoneDraft['region'], use: 'mobile' | 'emergency' = 'mobile') {
  const result = resolvePhone({raw, region}, {required:false, use})
  return result.ok ? result.value : raw
}

export function isPossibleMobile(value: string | null) {
  if (value === null) return true
  const result = resolvePhone({region:null, raw:value}, {required:true, use:'mobile'})
  return result.ok && result.value === value
}
