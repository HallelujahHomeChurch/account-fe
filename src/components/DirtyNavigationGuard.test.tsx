import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { act, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { DirtyNavigationGuard } from './DirtyNavigationGuard'

it('blocks navigation without offering discard during an in-flight save', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const router = createMemoryRouter([
    { path:'/', element:<><DirtyNavigationGuard dirty saving message="Discard?" />Editing</> },
    { path:'/next', element:<>Next</> },
  ])
  try {
    render(<RouterProvider router={router} />)
    await act(async()=>{await router.navigate('/next')})
    await waitFor(()=>expect(screen.getByText('Editing')).toBeVisible())
    expect(confirm).not.toHaveBeenCalled()
  } finally { confirm.mockRestore() }
})
