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
  const signInButton = screen.getByRole('button', { name: '登入' })
  expect(screen.getByText('登入')).toHaveClass('booking-account-caption')
  expect(signInButton).not.toHaveAttribute('aria-haspopup')
  await user.click(signInButton)
  expect(signIn).toHaveBeenCalledOnce()
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})

const member = { id: 'member', display_name: 'Member', email: 'member@example.test', avatar_url: '/example-avatar.png' }

it('opens the shared account menu and signs out through the session runtime', async () => {
  const signOut = vi.fn().mockResolvedValue(undefined)
  const user = userEvent.setup()
  render(<BookingHeader locale="zh-Hant" active="history" navigate={vi.fn()}
    account={{ session: { user: member, permissions: [], permissionAvailability: { status: 'available' } }, signOut }} />)
  const avatar = screen.getByRole('button', { name: '帳號選單' })
  fireEvent.error(avatar.querySelector('img')!)
  expect(avatar).toHaveTextContent('M')
  expect(screen.getByRole('link', { current: 'page' })).toHaveAttribute('href', '/reservations')
  await user.click(screen.getByRole('button', { name: '帳號選單' }))
  expect(await screen.findByRole('menuitem', { name: '帳戶' })).toHaveAttribute('href', 'https://account-test.alive.org.tw/profile')
  expect(screen.queryByRole('menuitem', { name: '登入' })).not.toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: '後台' })).not.toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: '預約' })).toHaveAttribute('href', 'https://booking-test.alive.org.tw/')
  expect(screen.getByRole('menuitem', { name: '官網' })).toHaveAttribute('href', 'https://www-test.alive.org.tw/zh-Hant')
  expect(screen.getByText('我的')).toHaveClass('booking-account-caption')
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['官網', '帳戶', '預約', '登出'])
  await user.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: '帳號選單' })).toHaveFocus()
  await user.click(avatar)
  await user.click(await screen.findByRole('menuitem', { name: '登出' }))
  expect(signOut).toHaveBeenCalledOnce()
})


it.each(['available', 'unavailable'] as const)('uses current %s permissions for the admin link', async status => {
  const user = userEvent.setup()
  const permissionAvailability = status === 'available' ? { status } : { status, code: 'permission_unavailable' as const }
  const signOut = vi.fn().mockRejectedValue(new Error('network'))
  render(<BookingHeader locale="zh-Hant" active="resources" navigate={vi.fn()}
    account={{ session: { user: member, permissions: ['cms:bulletins:read'], permissionAvailability }, signOut }} />)
  await user.click(screen.getByRole('button', { name: '帳號選單' }))
  const admin = screen.queryByRole('menuitem', { name: '後台' })
  if (status === 'available') expect(admin).toHaveAttribute('href', 'https://admin-test.alive.org.tw/')
  else expect(admin).not.toBeInTheDocument()
  await user.click(screen.getByRole('menuitem', { name: '登出' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('目前無法登出')
})

it('links directly to resource administration only for resource readers on desktop', () => {
  const session = { user: member, permissions: ['operations:resources:read'], permissionAvailability: { status: 'available' as const } }
  const { rerender } = render(<BookingHeader locale="zh-Hant" active="resources" navigate={vi.fn()}
    account={{ session, signOut: vi.fn() }} />)
  expect(screen.getByRole('link', { name: '資產管理' })).toHaveAttribute('href', 'https://admin-test.alive.org.tw/operations/resources')
  rerender(<BookingHeader locale="zh-Hant" active="resources" navigate={vi.fn()}
    account={{ session: { ...session, permissions: ['cms:bulletins:read'] }, signOut: vi.fn() }} />)
  expect(screen.queryByRole('link', { name: '資產管理' })).toBeNull()
})
