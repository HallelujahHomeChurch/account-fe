import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { PassportCountrySelect } from './PassportCountrySelect'

it('sorts all passport countries by locale and supports ISO alpha-3 and regional aliases', async () => {
  document.cookie = 'hhc_locale=en'
  const onChange = vi.fn()
  render(<LocaleProvider><PassportCountrySelect label="Country" value="" disabled={false} onChange={onChange} /></LocaleProvider>)
  await userEvent.click(screen.getByRole('button',{name:/Country/}))
  const input = await screen.findByRole('searchbox')
  const labels = screen.getAllByRole('option').slice(1).map(option => option.textContent ?? '')
  expect(labels).toHaveLength(249)
  expect(labels).toEqual([...labels].sort((a,b) => a.localeCompare(b,'en')))
  for (const [code,name] of [['JPN','Japan'], ['mys','Malaysia'], ['臺灣','Republic of China (Taiwan)']]) {
    fireEvent.change(input,{target:{value:code}})
    expect(await screen.findByRole('option',{name})).toBeVisible()
  }
  expect(onChange).not.toHaveBeenCalled()
})
