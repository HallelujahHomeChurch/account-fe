import { useLocale } from '../i18n/locale-context'
import { memberSaveMessages } from '../i18n/member-save'
import { selfProfileMessages } from '../i18n/self-profile'
import { sectionMessages } from '../i18n/sections'
import type { SectionResult } from './SelfProfileSections'

export type PersonalSection = 'basic' | 'additional' | 'emergency'
export type SaveResults = Partial<Record<PersonalSection, SectionResult>>

export function MemberSaveResults({ results }: { results: SaveResults }) {
  const { locale } = useLocale()
  const t = memberSaveMessages[locale]
  const labels = { ...selfProfileMessages[locale], emergency: sectionMessages[locale].emergency }
  const sections = (['basic','additional','emergency'] as const).filter(key => results[key] && results[key] !== 'unchanged')
  // Single-section feedback is already next to that section.
  if (sections.length < 2) return null
  return <div className="member-wide" role="status" aria-atomic="true">
    <ul aria-label={t.heading}>
      {sections.map(key => {
        const state = results[key]
        return state && state !== 'unchanged' && <li key={key} className={state === 'saved' || state === 'saving' ? undefined : 'form-error'}>
          {labels[key]} · {t[state]}
        </li>
      })}
    </ul>
  </div>
}
