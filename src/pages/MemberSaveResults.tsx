import { memberCardMessages } from '../i18n/member-cards'
import { useLocale } from '../i18n/locale-context'
import { memberSaveMessages } from '../i18n/member-save'
import { selfProfileMessages } from '../i18n/self-profile'
import { sectionMessages } from '../i18n/sections'
import type { SectionResult } from './SelfProfileSections'

export type SaveGroup = 'personal' | 'travel'
export type PersonalSection = 'basic' | 'additional' | 'emergency'
export type SaveResults = Partial<Record<PersonalSection, SectionResult>>

const saveToastMessages = {
  'zh-Hant': { partial:'部分未儲存', saveFailed:'儲存失敗' },
  'zh-Hans': { partial:'部分未保存', saveFailed:'保存失败' },
  en: { partial:'Some changes were not saved', saveFailed:'Save failed' },
  ja: { partial:'一部未保存', saveFailed:'保存に失敗しました' },
  ko: { partial:'일부 변경 사항이 저장되지 않았습니다', saveFailed:'저장 실패' },
}

export function SaveMessage({ group, tone }: { group: SaveGroup; tone: 'success' | 'warning' | 'danger' }) {
  const { locale } = useLocale()
  const t = saveToastMessages[locale]
  const label = group === 'travel' ? selfProfileMessages[locale].travel : memberCardMessages[locale].title
  return <>
    <span className="member-save-label">{label} · </span>
    {tone === 'success' ? memberSaveMessages[locale].saved : tone === 'warning' ? t.partial : t.saveFailed}
  </>
}

export function MemberSaveResults({ results }: { results: SaveResults }) {
  const { locale } = useLocale()
  const t = memberSaveMessages[locale]
  const labels = { ...selfProfileMessages[locale], emergency: sectionMessages[locale].emergency }
  const sections = (['basic','additional','emergency'] as const).filter(key => results[key] && results[key] !== 'unchanged')
  if (sections.length < 2) return null
  // Announce progress without pushing the save button down. Keep issues visible.
  const progressing = sections.some(key => results[key] === 'saving') &&
    sections.every(key => results[key] === 'saving' || results[key] === 'saved')
  return <div className={progressing ? 'hhc-sr-only' : 'member-wide'} role="status" aria-atomic="true">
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
