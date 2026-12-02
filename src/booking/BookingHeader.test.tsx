import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { BookingHeader } from './BookingHeader'

it('opens guest sign-in from the avatar and preserves the booking links', async () => {
  const user = userEvent.setup()
  const navigate = vi.fn(), signIn = vi.fn()
  render(<BookingHeader locale="zh-Hant" active="resources" navigate={navigate} onSignIn={signIn} />)
  expect(screen.getByRole('link', { current: 'page' })).toHaveAttribute('href', '/')
  await user.click(screen.getByRole('link', { name: '我的申請' }))
  expect(navigate).toHaveBeenCalledWith('history')
  await user.click(screen.getByRole('button', { name: '帳號選單' }))
  await user.click(await screen.findByRole('menuitem', { name: '登入' }))
  expect(signIn).toHaveBeenCalledOnce()
})

it('opens account management for the signed-in member', async () => {
  const user = userEvent.setup()
  render(<BookingHeader locale="zh-Hant" active="history" navigate={vi.fn()}
    user={{ id: 'member', display_name: 'Member', email: 'member@example.test', avatar_url: '/example-avatar.png' }} />)
  const avatar = screen.getByRole('button', { name: '帳號選單' })
  fireEvent.error(avatar.querySelector('img')!)
  expect(avatar).toHaveTextContent('M')
  expect(screen.getByRole('link', { current: 'page' })).toHaveAttribute('href', '/reservations')
  await user.click(screen.getByRole('button', { name: '帳號選單' }))
  expect(await screen.findByRole('menuitem', { name: '個人資訊' })).toHaveAttribute('href', 'https://account-test.alive.org.tw/profile')
  expect(screen.queryByRole('menuitem', { name: '登入' })).not.toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: '帳號選單' })).toHaveFocus()
})
