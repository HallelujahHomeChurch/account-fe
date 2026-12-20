import { act, fireEvent, render, screen } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { correctionCatalog } from '../features/email-correction/catalog'
import { CorrectionController, type CorrectionClient } from '../features/email-correction/controller'
import { emailCorrectionMessages } from '../features/email-correction/messages'
import { DataRequestsPage } from './DataRequestsPage'

afterEach(() => vi.useRealTimers())

it.each([503, 429])('shows one initial %i error and reloads only on manual retry', async status => {
  vi.useFakeTimers()
  const capability = vi.fn().mockRejectedValueOnce({ status, retryAfter: '5' })
    .mockResolvedValue({ dataRequests: { emailCorrection: { enabled: true } } })
  const current = vi.fn().mockResolvedValue({ request: null })
  const currentEmail = 'example@example.invalid'
  const catalog = vi.fn().mockResolvedValue({
    currentEmail, items: [{ kind: 'email_change', fields: correctionCatalog[0].fields }],
    eligibility: { status: 'eligible' }, allowedActions: ['reauth'],
  })
  const controller = new CorrectionController({ capability, current, catalog } as unknown as CorrectionClient,
    { currentEmail, eligible: true }, vi.fn())
  function ConnectedView() {
    const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
    return <DataRequestsPage {...state} locale="en" onEmailChange={vi.fn()} onAction={action => void controller.action(action)} />
  }
  const t = emailCorrectionMessages.en
  try {
    render(<ConnectedView />)
    expect(screen.queryByText(t.paused)).toBeNull()
    await act(() => controller.load())
    expect(screen.getByRole('alert')).toHaveTextContent(t.loadError)
    expect(screen.queryByText(t.paused)).toBeNull()
    const retry = screen.getByRole('button', { name: t.retry })
    if (status === 429) {
      expect(retry).toBeDisabled()
      await act(() => vi.advanceTimersByTimeAsync(4999))
      expect(retry).toBeDisabled()
      await act(() => vi.advanceTimersByTimeAsync(1))
    }
    expect(retry).toBeEnabled()
    expect(capability).toHaveBeenCalledOnce()
    expect(current).toHaveBeenCalledOnce()
    expect(catalog).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(retry) })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText(t.newEmail)).toBeVisible()
    expect(capability).toHaveBeenCalledTimes(2)
    expect(current).toHaveBeenCalledTimes(2)
    expect(catalog).toHaveBeenCalledOnce()
  } finally { controller.dispose() }
})
