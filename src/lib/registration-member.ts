import type { FormDefinition } from './registration-form'

export const registrationFields = ['birthday', 'name', 'nationality', 'phone'] as const
export type RegistrationField = typeof registrationFields[number]

export function registrationField(value: unknown): value is RegistrationField {
  return registrationFields.some(field => field === value)
}

// Consent covers every member question, including optional and conditional
// questions. Only the projected visible fields affect required validation.
export function requestedFields(form: FormDefinition): RegistrationField[] | null {
  const fields = new Set<RegistrationField>()
  for (const page of form.Pages) {
    for (const question of page.Questions) {
      if (question.Kind !== 'member') continue
      if (question.Individual !== true || !registrationField(question.Field)) return null
      fields.add(question.Field)
    }
  }
  return registrationFields.filter(field => fields.has(field))
}
