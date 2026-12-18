import type { components } from '@hallelujahhomechurch/operations-client'

export type FormDefinition = components['schemas']['RegistrationProgramForm']
type Question = components['schemas']['RegistrationProgramQuestion']
type Answer = { question: string; values: string[] }
export type FormField = { key: string; person: number; question: Question; values: string[] }
export type Draft = Record<string, string[]>

// The server only accepts conditions on earlier choices. Scope -1 is shared.
export function project(form: FormDefinition, count: number, input: Draft) {
  const common: Answer[] = []
  const people: Answer[][] = Array.from({ length: count }, () => [])
  const positions = people.map((_, index) => index)
  const draft: Draft = {}
  const pages = form.Pages.map(page => {
    const fields: FormField[] = []
    for (const question of page.Questions) {
      for (const person of question.Individual ? positions : [-1]) {
        if (question.When?.some(({ Parent, Option }) => !(draft[person + ':' + Parent] ?? draft['-1:' + Parent])?.includes(Option))) continue
        const key = person + ':' + question.ID
        const values = question.Kind === 'member' ? [] : input[key] ?? []
        fields.push({ key, person, question, values })
        if (values.length) {
          draft[key] = values
          const answers = person < 0 ? common : people[person]
          answers.push({ question: question.ID, values })
        }
      }
    }
    return { title: page.Title, fields }
  }).filter(page => page.fields.length)
  return { pages, draft, common, people }
}

export function validate(field: FormField) {
  return validateWithProfile(field, [])
}

export function validateWithProfile({ question, values }: FormField, available: readonly string[]) {
  if (question.Kind === 'member') return question.Required && !available.includes(question.Field ?? '') ? 'profile' : undefined
  if (!values.length) return question.Required ? 'invalid' : undefined
  const value = values[0]
  if (question.Kind !== 'multi' && values.length !== 1) return 'invalid'
  switch (question.Kind) {
    case 'number':
      return /^-?(0|[1-9][0-9]{0,17})(\.[0-9]{1,8})?$/.test(value) ? undefined : 'invalid'
    case 'date':
      return /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) && !value.startsWith('0000')
        && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value ? undefined : 'invalid'
    case 'short':
    case 'long':
      return value.trim() && [...value].length <= (question.Kind === 'short' ? 500 : 10000) ? undefined : 'invalid'
    case 'single':
    case 'multi':
    case 'dropdown':
      return values.every(v => question.Options?.some(o => o.ID === v)) ? undefined : 'invalid'
    default:
      return 'invalid'
  }
}
