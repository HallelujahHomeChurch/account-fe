import type { OperationsAccessSnapshot } from '@hallelujahhomechurch/operations-client'
import { afterEach, expect, it, vi } from 'vitest'
import { hasProductAdminAccess, productAccountDestinations } from './product-account-menu'

afterEach(() => vi.unstubAllEnvs())

it.each([
  ['account.alive.org.tw', 'account', ''],
  ['booking.alive.org.tw', 'booking', ''],
  ['account-test.alive.org.tw', 'account', '-test'],
  ['booking-test.alive.org.tw', 'booking', '-test'],
  ['127.0.0.1', 'booking', '-test'],
] as const)('routes %s to the matching environment and locale', (hostname, site, suffix) => {
  expect(productAccountDestinations(site, 'ja', true, hostname)).toEqual({
    website: { label: '公式サイト', href: `https://www${suffix}.alive.org.tw/ja` },
    account: { label: 'アカウント', href: `https://account${suffix}.alive.org.tw/profile` },
    booking: { label: '予約', href: `https://booking${suffix}.alive.org.tw/` },
    admin: { label: '管理画面', href: `https://admin${suffix}.alive.org.tw/` },
  })
})

it('sends members to the localized public transfer page only on known Account tiers', () => {
  expect(productAccountDestinations('account', 'zh-Hant', false, 'account.alive.org.tw', true)?.secureTransfer)
    .toEqual({label:'安全傳遞', href:'https://www.alive.org.tw/zh-Hant/secure'})
  expect(productAccountDestinations('booking', 'en', true, 'booking.alive.org.tw', true)?.secureTransfer).toBeUndefined()
  vi.stubEnv('VITE_PUBLIC_SITE_URL', 'https://website.example.test/')
  expect(productAccountDestinations('account', 'en', true, 'account.example.test', true)?.secureTransfer).toBeUndefined()
})

it('requires an explicit website on unknown hosts and keeps their own Account profile address', () => {
  const hostname = 'account.example.test'
  vi.stubEnv('VITE_PUBLIC_SITE_URL', '')
  expect(productAccountDestinations('account', 'en', true, hostname)).toBeUndefined()
  vi.stubEnv('VITE_PUBLIC_SITE_URL', 'https://website.example.test/')
  expect(productAccountDestinations('account', 'en', true, hostname)).toEqual({
    website: { label: 'Church website', href: 'https://website.example.test/en' },
    account: { label: 'My account', href: '/profile' },
  })
  expect(productAccountDestinations('booking', 'en', true, 'booking.example.test')).toBeUndefined()
})

const orgUnit = { id: 'family', kind: 'family' as const, name: 'Family' }
const responsibility = { responsibilityId: 'responsibility', orgUnit }
const role = { role: 'reservation_approver' as const, assignmentId: 'assignment', orgUnit }
const ordinary: OperationsAccessSnapshot = {
  memberDetailsEligible: false,
  memberships: [],
  responsibilities: [],
  orgRoles: [],
  entitlements: [],
  version: 'fixture',
}

it('recognizes a valid responsibility and a valid scoped role', () => {
  expect(hasProductAdminAccess([], { ...ordinary, responsibilities: [responsibility] })).toBe(true)
  expect(hasProductAdminAccess([], { ...ordinary, orgRoles: [role] })).toBe(true)
})

it.each([
  ['null responsibility', { responsibilities: [null] }],
  ['blank responsibility ID', { responsibilities: [{ ...responsibility, responsibilityId: ' ' }] }],
  ['missing responsibility unit', { responsibilities: [{ responsibilityId: 'responsibility' }] }],
  ['blank responsibility unit ID', { responsibilities: [{ ...responsibility, orgUnit: { ...orgUnit, id: ' ' } }] }],
  ['blank role', { responsibilities: [responsibility], orgRoles: [{ ...role, role: ' ' }] }],
  ['missing assignment ID', { orgRoles: [{ role: role.role, orgUnit }] }],
  ['blank assignment ID', { orgRoles: [{ ...role, assignmentId: ' ' }] }],
  ['missing role unit', { orgRoles: [{ role: role.role, assignmentId: 'assignment' }] }],
  ['blank role unit ID', { orgRoles: [{ ...role, orgUnit: { ...orgUnit, id: ' ' } }] }],
] as const)('rejects scoped grants and preserves global grants for a %s', (_, patch) => {
  const invalid = { ...ordinary, ...patch } as unknown as OperationsAccessSnapshot
  expect(hasProductAdminAccess([], invalid)).toBe(false)
  expect(hasProductAdminAccess(['cms:bulletins:read'], invalid)).toBe(true)
})
