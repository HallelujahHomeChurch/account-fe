import { useToast } from '@hallelujahhomechurch/ui'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SaveMessage, type PersonalSection, type SaveGroup, type SaveResults } from './MemberSaveResults'
import type { SectionResult } from './SelfProfileSections'

export function useMemberSaveFeedback(paused: boolean) {
  const toast = useToast()
  const [results, setResults] = useState<SaveResults>({})
  const [recovered, setRecovered] = useState(false)
  const submitted = useRef(new Set<PersonalSection>())
  const active = useRef<Partial<Record<SaveGroup, number>>>({})

  const dismiss = useCallback((group: SaveGroup) => {
    const id = active.current[group]
    if (id !== undefined) toast.dismiss(id)
    delete active.current[group]
  }, [toast])

  useLayoutEffect(() => () => {
    submitted.current.clear()
    dismiss('personal')
    dismiss('travel')
  }, [paused, dismiss])

  const notify = useCallback((group: SaveGroup, states: SectionResult[]) => {
    if (document.hidden || states.includes('uncertain') || states.includes('unchanged')) return
    const saved = states.includes('saved')
    const tone = !saved ? 'danger' : states.every(state => state === 'saved') ? 'success' : 'warning'
    dismiss(group)
    active.current[group] = toast.add({ tone, message: <SaveMessage group={group} tone={tone} /> })
  }, [dismiss, toast])

  function beginPersonal() {
    submitted.current.clear()
    setRecovered(false)
    setResults({})
  }

  const onResult = useCallback((section: PersonalSection | 'travel', result: SectionResult, explicitSave = false) => {
    if (result === 'unchanged' || result === 'saving') dismiss(section === 'travel' ? 'travel' : 'personal')
    if (section === 'travel') {
      if (explicitSave && result !== 'saving') notify('travel', [result])
      return
    }

    // Each submitted editor reports saving synchronously. Ignore other edits,
    // clears and manual recovery when deciding the outcome of this submission.
    if (explicitSave && result === 'saving') submitted.current.add(section)
    if (!explicitSave && submitted.current.has(section)) submitted.current.clear()
    if (!explicitSave && result === 'saved') setRecovered(true)
    setResults(old => old[section] === result ? old : { ...old, [section]: result })
  }, [dismiss, notify])

  useEffect(() => {
    if (paused || !submitted.current.size) return
    const states = Array.from(submitted.current, key => results[key] ?? 'saving')
    if (states.includes('saving')) return
    submitted.current.clear()
    notify('personal', states)
  }, [results, paused, notify])

  const showBreakdown = recovered || Object.values(results).some(state => state !== 'saved' && state !== 'unchanged')
  return { results, setResults, beginPersonal, onResult, showBreakdown }
}
