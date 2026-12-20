import { AccountMenu, Button, Menu } from '@hallelujahhomechurch/ui'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { createMemoryRouter, Link, MemoryRouter, RouterProvider, useLocation } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { AccountHeaderSearch } from './AccountHeaderSearch'
import { AccountNavigationFocus } from './AccountNavigationFocus'
import { AccountSectionFocus } from './AccountSectionFocus'
import { DataRequestsPage } from '../pages/DataRequestsPage'
import { DirtyNavigationGuard } from './DirtyNavigationGuard'

afterEach(() => {
  document.documentElement.scrollTop = 0
  vi.restoreAllMocks()
})
const frame = () => act(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))

function Shell({ mobile = false, dirty = false, saving = false }) {
  const { pathname } = useLocation()
  const [ready, setReady] = useState(false)
  const [value, setValue] = useState('')
  return <div className="account-app">
    <AccountHeaderSearch key={pathname} value={value} onChange={setValue}
      items={[{ id: 'sections', label: 'Personal details', category: 'Account', keywords: [], to: '/profile/sections' },
        { id: 'password', label: 'Password', category: 'Security', keywords: [], to: '/security#password' }]} />
    <nav className="account-sidebar">
      <Link to="/profile" state={{ accountFrom: pathname }}>Profile</Link>
      <Link to="/security" state={{ accountFrom: pathname }}>Security</Link>
    </nav>
    <div className="account-content"><main tabIndex={-1}>
      <AccountNavigationFocus mobile={mobile} morePaths={[]} />
      <AccountSectionFocus />
      {pathname === '/profile/member-details' && <DirtyNavigationGuard dirty={dirty} saving={saving} message="Leave?" />}
      {pathname === '/data-requests' ? <DataRequestsPage locale="en" currentEmail="example@example.invalid" newEmail=""
        view={ready ? 'form' : 'loading'} onAction={vi.fn()} onEmailChange={vi.fn()} />
        : <h1 key={pathname}>{pathname}</h1>}
      <input aria-label="Draft" onChange={() => setReady(true)} />
      {pathname === '/security' && <section tabIndex={-1} id="password">Change</section>}
    </main></div>
  </div>
}

function setup(props = {}, initial = '/profile/member-details') {
  const router = createMemoryRouter([{ path: '*', element: <Shell {...props} /> }], { initialEntries: [initial] })
  render(<RouterProvider router={router} />)
  const panel = document.querySelector('.account-content')!
  const sidebar = document.querySelector('.account-sidebar')!
  document.documentElement.scrollTop = 240
  panel.scrollTop = 120
  sidebar.scrollTop = 70
  return { router, panel, sidebar }
}

it.each([true, false])('moves once after confirmed navigation, mobile=%s', async mobile => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const { router, panel, sidebar } = setup({ mobile, dirty: true })
  fireEvent.click(screen.getByText('Profile'))
  await waitFor(() => expect(screen.getByRole('heading')).toHaveFocus(), { timeout: 5000 })
  expect(confirm).toHaveBeenCalledOnce()
  expect(panel.scrollTop).toBe(mobile ? 120 : 0)
  expect(document.documentElement.scrollTop).toBe(mobile ? 0 : 240)
  expect(sidebar.scrollTop).toBe(70)
  await userEvent.tab()
  expect(screen.getByLabelText('Draft')).toHaveFocus()
  panel.scrollTop = 44
  document.documentElement.scrollTop = 50
  fireEvent.click(screen.getByText('Profile'))
  await frame()
  expect(screen.getByLabelText('Draft')).toHaveFocus()
  await act(() => router.navigate(-1))
  await act(() => router.navigate(1))
  await frame()
  expect(panel.scrollTop).toBe(44)
  expect(document.documentElement.scrollTop).toBe(50)
})

it.each([true, false])('preserves a blocked draft after closing search, saving=%s', async saving => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const { router, panel } = setup({ dirty: true, saving })
  const user = userEvent.setup()
  fireEvent.change(screen.getByLabelText('Draft'), { target: { value: 'unsaved' } })
  await user.click(screen.getByRole('button', { name: 'Search account settings' }))
  await user.type(screen.getByRole('searchbox'), 'Personal{Enter}')
  await user.click(await screen.findByRole('link', { name: /Personal details/ }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Search account settings' })).toHaveFocus(), { timeout: 5000 })
  expect(confirm).toHaveBeenCalledTimes(saving ? 0 : 1)
  expect(router.state.location.pathname).toBe('/profile/member-details')
  expect(screen.getByLabelText('Draft')).toHaveValue('unsaved')
  expect(panel.scrollTop).toBe(120)
})

it.each([
  ['/profile', 'Personal', '/profile/sections', 0],
  ['/profile', 'Password', 'Change', 120],
  ['/security', 'Password', 'Change', 120],
] as const)('routes search from %s to %s after closing its dialog', async (initial, term, target, expectedTop) => {
  const { panel } = setup({}, initial)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Search account settings' }))
  await user.type(screen.getByRole('searchbox'), term + '{Enter}')
  await user.click(await screen.findByRole('link', { name: new RegExp(term) }))
  await waitFor(() => expect(screen.getByText(target)).toHaveFocus(), { timeout: 5000 })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(panel.scrollTop).toBe(expectedTop)
})

it('cancels a late invitation after focus moves, and lets the latest destination win', async () => {
  const { router, panel } = setup({}, '/profile')
  await act(() => router.navigate('/profile/member-details#family', { state: { reviewInvitation: true } }))
  screen.getByLabelText('Draft').focus()
  const card = document.createElement('section')
  card.id = 'family'
  card.tabIndex = -1
  card.scrollIntoView = vi.fn()
  screen.getByRole('main').append(card)
  await frame()
  expect(screen.getByLabelText('Draft')).toHaveFocus()
  expect(card.scrollIntoView).not.toHaveBeenCalled()
  await act(() => router.navigate('/profile/member-details#family'))
  await waitFor(() => expect(card).toHaveFocus())
  expect(card.scrollIntoView).toHaveBeenCalledOnce()
  expect(panel.scrollTop).toBe(120)
  fireEvent.click(screen.getByText('Profile'))
  fireEvent.click(screen.getByText('Security'))
  await waitFor(() => expect(screen.getByText('/security')).toHaveFocus())
})

function Responsive({ mobile, available = true }: { mobile: boolean; available?: boolean }) {
  const account = <AccountMenu labels={{ greeting: 'Hello', menu: 'Account', signOut: 'Exit' }}
    user={{ name: 'Example', email: 'example@example.invalid' }} onSignOut={vi.fn()} />
  return <div className="account-app">
    {!mobile && <header>{account}</header>}
    {!mobile && <nav className="account-sidebar">{available && <Link to="/family">Family</Link>}</nav>}
    <main tabIndex={-1}>
      <AccountNavigationFocus mobile={mobile} morePaths={available ? ['/family'] : []} />
      <h1>Page</h1><input aria-label="Text" />
    </main>
    {mobile && <nav className="account-mobile-tabs">
      {available && <Menu label="More" popoverClassName="account-more-popover" items={[{ id: '/family', label: 'Family' }]}
        onAction={vi.fn()} trigger={<Button data-account-more="true">More</Button>} />}
      {account}
    </nav>}
  </div>
}

it('returns an open account menu to the new trigger and maps More items in both directions', async () => {
  const tree = (mobile: boolean, available = true) => <MemoryRouter><Responsive mobile={mobile} available={available} /></MemoryRouter>
  const { rerender } = render(tree(true))
  const user = userEvent.setup()
  await user.click(screen.getByText('More'))
  screen.getByRole('menuitem', { name: 'Family' }).focus()
  rerender(tree(false))
  expect(screen.getByText('Family')).toHaveFocus()
  expect(screen.queryByRole('menu')).toBeNull()
  rerender(tree(true))
  expect(screen.getByText('More')).toHaveFocus()
  expect(screen.queryByRole('menu')).toBeNull()
  for (const mobile of [false, true]) {
    await user.click(screen.getByRole('button', { name: 'Account' }))
    screen.getByRole('menuitem', { name: 'Exit' }).focus()
    rerender(tree(mobile))
    await frame()
    expect(screen.getByRole('button', { name: 'Account' })).toHaveFocus()
    expect(screen.queryByRole('menu')).toBeNull()
  }
  screen.getByText('More').focus()
  rerender(tree(true, false))
  expect(screen.getByText('Page')).toHaveFocus()
  screen.getByLabelText('Text').focus()
  rerender(tree(false))
  expect(screen.getByLabelText('Text')).toHaveFocus()
})

it('restores the standalone invitation target when its first read fails', async () => {
  const { router, panel } = setup({}, '/profile')
  await act(() => router.navigate('/family', { state: { reviewInvitation: true } }))
  const card = document.createElement('section')
  card.id = 'family'
  card.tabIndex = -1
  card.innerHTML = '<p role="alert">Unavailable</p><button>Retry</button>'
  screen.getByRole('main').append(card)
  await waitFor(() => expect(card).toHaveFocus())
  expect(panel.scrollTop).toBe(120)
  await userEvent.tab()
  expect(screen.getByText('Retry')).toHaveFocus()
})

it('stops waiting for a protected page if the user scrolls during loading', async () => {
  const { router, panel } = setup({}, '/profile')
  const modal = document.createElement('div')
  modal.setAttribute('role', 'dialog')
  screen.getByRole('main').append(modal)
  await act(() => router.navigate('/profile/sections', { state: { accountFrom: '/profile' } }))
  panel.scrollTop = 90
  fireEvent.scroll(panel)
  modal.remove()
  await frame()
  expect(screen.getByRole('heading')).not.toHaveFocus()
  expect(panel.scrollTop).toBe(90)
})

it.each([true, false])('leaves the initial correction form to the step handler, moved=%s', async moved => {
  const { router, panel } = setup({}, '/profile')
  await act(() => router.navigate('/data-requests', { state: { accountFrom: '/profile' } }))
  const title = screen.getByRole('heading', { level: 1 })
  const focus = vi.spyOn(title, 'focus')
  await frame()
  expect(focus).not.toHaveBeenCalled()
  const input = screen.getByLabelText('Draft')
  if (moved) input.focus()
  fireEvent.change(input, { target: { value: 'ready' } })
  await frame()
  expect(focus).toHaveBeenCalledTimes(moved ? 0 : 1)
  expect(moved ? input : title).toHaveFocus()
  expect(panel.scrollTop).toBe(moved ? 120 : 0)
})
