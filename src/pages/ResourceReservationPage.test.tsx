import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'

import { useAuth } from '../auth/auth-context'
import { LocaleProvider } from '../i18n/locale-context'
import { OperationsApiError } from '../lib/operations-api'
import { ResourceReservationPage } from './ResourceReservationPage'
import { MyResourceReservationsPage } from './MyResourceReservationsPage'

vi.mock('../auth/auth-context', () => ({ useAuth: vi.fn() }))

const resource = { id: 'resource-1', key: 'main-hall', name: 'Main hall', timezone: 'Asia/Taipei' }
const operationsApi = { listMyResources: vi.fn(), getAvailability: vi.fn(), createReservation: vi.fn(), listMyReservations: vi.fn(), cancelReservation: vi.fn() }

function LocationProbe() { return <span data-testid="path">{useLocation().pathname}</span> }

beforeEach(() => {
  vi.resetAllMocks()
  operationsApi.getAvailability.mockResolvedValue({ busyIntervals: [] })
  operationsApi.createReservation.mockResolvedValue({ id: 'reservation-1' })
  vi.mocked(useAuth).mockReturnValue({ operationsApi } as never)
})

it('removes the request form when Operations revokes resource access', async () => {
  operationsApi.getAvailability.mockRejectedValue(new OperationsApiError(404))
  render(<MemoryRouter initialEntries={[{ pathname: '/resources/main-hall', state: { resource } }]}><LocaleProvider><Routes><Route path="/resources/:resourceKey" element={<ResourceReservationPage />} /></Routes></LocaleProvider></MemoryRouter>)
  expect(await screen.findByRole('alert')).toHaveTextContent('You are no longer eligible to request this resource.')
  expect(screen.queryByRole('button', { name: 'Submit request' })).not.toBeInTheDocument()
})

it('submits one typed reservation request through the Operations client', async () => {
  const user = userEvent.setup()
  render(<MemoryRouter initialEntries={[{ pathname: '/resources/main-hall', state: { resource } }]}><LocaleProvider><Routes><Route path="/resources/:resourceKey" element={<ResourceReservationPage />} /><Route path="/resources/reservations" element={<LocationProbe />} /></Routes></LocaleProvider></MemoryRouter>)
  expect(await screen.findByRole('heading', { name: 'Request resource: Main hall' })).toBeInTheDocument()
  await user.type(screen.getByLabelText('Purpose'), 'Small group')
  await user.click(screen.getByRole('button', { name: 'Submit request' }))
  await waitFor(() => expect(operationsApi.createReservation).toHaveBeenCalledWith(expect.objectContaining({ resourceId: 'resource-1', purpose: 'Small group' }), expect.any(String)))
  expect(screen.getByTestId('path')).toHaveTextContent('/resources/reservations')
})

it.each([
  ['automatic', 'requested', 'Request submitted for review.'],
  ['manual', 'approved', 'Reservation confirmed.'],
])('displays the committed result when the resource policy changes during submission (%s)', async (approvalMode, status, expected) => {
  operationsApi.createReservation.mockResolvedValue({ id: 'reservation-1', status })
  operationsApi.listMyReservations.mockResolvedValue([{ id: 'reservation-1', purpose: 'Class', status, startsAt: '2026-12-14T10:00:00Z', endsAt: '2026-12-14T12:00:00Z' }])
  render(<MemoryRouter initialEntries={[{ pathname: '/resources/main-hall', state: { resource: { ...resource, approvalMode } } }]}><LocaleProvider><Routes><Route path="/resources/:resourceKey" element={<ResourceReservationPage />} /><Route path="/resources/reservations" element={<MyResourceReservationsPage />} /></Routes></LocaleProvider></MemoryRouter>)
  expect(await screen.findByText(approvalMode === 'manual' ? 'Staff will review this request.' : 'Available time slots are confirmed immediately.')).toBeInTheDocument()
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Purpose'), 'Class')
  await user.click(screen.getByRole('button', { name: approvalMode === 'manual' ? 'Submit request' : 'Book time slot' }))
  expect(await screen.findByText(expected)).toHaveAttribute('role', 'status')
})

it('uses the original submission key when confirming the same booking after an interrupted response', async () => {
  operationsApi.createReservation.mockRejectedValueOnce(new TypeError('Network response lost'))
  render(<MemoryRouter initialEntries={[{ pathname: '/resources/main-hall', state: { resource } }]}><LocaleProvider><Routes><Route path="/resources/:resourceKey" element={<ResourceReservationPage />} /><Route path="/resources/reservations" element={<LocationProbe />} /></Routes></LocaleProvider></MemoryRouter>)
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('Purpose'), 'Practice')
  await user.click(screen.getByRole('button', { name: 'Submit request' }))
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Submit request' }))
  expect(operationsApi.createReservation.mock.calls[1]).toEqual(operationsApi.createReservation.mock.calls[0])
})
