import { expect, it } from 'vitest'
import { project, validate, type FormDefinition } from './registration-form'

const form: FormDefinition = { ID: 'form', Pages: [
  { ID: 'one', Title: 'One', Questions: [
    { ID: 'meal', Label: 'Meals', Kind: 'single', Options: [{ ID: 'yes', Label: 'Yes' }, { ID: 'no', Label: 'No' }] },
    { ID: 'food', Individual: true, Label: 'Food', Kind: 'multi', When: [{ Parent: 'meal', Option: 'yes' }], Options: [{ ID: 'other', Label: 'Other' }] },
  ] },
  { ID: 'two', Title: 'Two', Questions: [
    { ID: 'detail', Individual: true, Required: true, Label: 'Details', Kind: 'long', When: [{ Parent: 'food', Option: 'other' }] },
  ] },
] }

it('separates shared answers from ordered participants and prunes hidden descendants', () => {
  const draft = { '-1:meal': ['yes'], '1:food': ['other'], '1:detail': ['sample'] }
  const active = project(form, 2, draft)
  expect(active.pages[1].fields.map(x => x.key)).toEqual(['1:detail'])
  expect(active.common).toEqual([{ question: 'meal', values: ['yes'] }])
  expect(active.people).toEqual([[], [{ question: 'food', values: ['other'] }, { question: 'detail', values: ['sample'] }]])
  const hidden = project(form, 2, { ...draft, '-1:meal': ['no'] })
  expect(hidden.pages).toHaveLength(1)
  expect(hidden.people).toEqual([[], []])
  expect(hidden.draft).toEqual({ '-1:meal': ['no'] })
})

it('does not accept unavailable profile answers or emit them', () => {
  const projected = project({ ID: 'form', Pages: [{ ID: 'p', Title: 'A', Questions: [
    { ID: 'profile', Label: 'Profile', Kind: 'member', Individual: true, Required: true },
  ] }] }, 1, { '0:profile': ['forged'] })
  expect(projected.people).toEqual([[]])
  expect(validate(projected.pages[0].fields[0])).toBe('profile')
})

it('requires an answer for the visible participant only', () => {
  const projected = project(form, 2, { '-1:meal': ['yes'], '1:food': ['other'] })
  expect(projected.pages[1].fields.map(validate)).toEqual(['invalid'])
})
