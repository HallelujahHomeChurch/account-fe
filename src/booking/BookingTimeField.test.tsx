import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { BookingTimeField } from './BookingTimeField'
import { bookingMessages } from './messages'

function Form() {
  const [value, setValue] = useState('2033-09-20T09:15')
  return <>
    <BookingTimeField id="booking-start" name="start" label="Start" value={value} onChange={setValue} t={bookingMessages.en} />
    <output>{value}</output>
  </>
}

it.each([['hr', '00', '23', 24], ['min', '00', '45', 4]] as const)(
  'keeps keyboard focus at both ends of the shared %s list',
  async (unit, first, last, count) => {
    render(<Form />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: new RegExp('Start · ' + unit) }))
    expect(screen.getAllByRole('option')).toHaveLength(count)
    await user.keyboard('{Home}{ArrowUp}')
    expect(document.activeElement).toHaveAttribute('data-key', first)
    await user.keyboard('{End}{ArrowDown}')
    expect(document.activeElement).toHaveAttribute('data-key', last)
    await user.keyboard('{Enter}')
    expect(screen.getByRole('status')).toHaveTextContent(unit === 'hr' ? '2033-09-20T23:15' : '2033-09-20T09:45')
  },
)

it('selects a Taipei civil day from the shared calendar without changing the clock', async () => {
  render(<Form />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /Start · Reservation calendar/i }))
  const nextDay = screen.getAllByRole('button').find(button =>
    button.classList.contains('hhc-calendar__cell') && button.textContent === '21',
  )
  expect(nextDay).toBeDefined()
  await user.click(nextDay!)
  expect(screen.getByRole('status')).toHaveTextContent('2033-09-21T09:15')
})
