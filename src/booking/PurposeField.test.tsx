import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { BookingClient, type Identity, type Reservation } from './transport'
import { PurposeField } from './PurposeField'

function Form({ client }: { client: BookingClient }) {
  const [value, update] = useState('')
  return <PurposeField aria-label="用途" client={client} value={value} update={update} acceptLabel="套用" />
}

it('suggests the most recently created matching purpose, accepts by Tab or click, and isolates guest sessions', async () => {
  const client = new BookingClient({ kind: 'member', subject: 'member', runtime: {} } as Identity)
  const row: Reservation = { id: 'old', version: 1, status: 'approved', startsAt: '2034-01-02T00:00:00Z', endsAt: '2034-01-03T00:00:00Z' }
  vi.spyOn(client, 'history').mockResolvedValue({ reservations: [
    { ...row, purpose: '同工聚餐', createdAt: '2025-07-01' },
    { ...row, id: 'new', purpose: '敬拜團練習', createdAt: '2026-07-01' },
  ] })
  const { rerender } = render(<Form client={client} />)
  const field = screen.getByRole('textbox')
  const latest = await screen.findByRole('button', { name: '套用 · 敬拜團練習' })
  expect(field).toHaveValue('')
  await userEvent.click(latest)
  expect(field).toHaveValue('敬拜團練習')
  await userEvent.clear(field)
  await userEvent.type(field, '同')
  expect(screen.getByRole('button', { name: '套用 · 同工聚餐' })).toBeVisible()
  await userEvent.keyboard('{Tab}')
  expect(field).toHaveValue('同工聚餐')
  await userEvent.clear(field)
  const guest = new BookingClient({ kind: 'guest' })
  const history = vi.spyOn(guest, 'history')
  rerender(<Form client={guest} />)
  expect(screen.queryByRole('button')).toBeNull()
  expect(history).not.toHaveBeenCalled()
})
