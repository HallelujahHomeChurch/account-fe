import type { RegistrationCompanions } from './operations-api'

export type CompanionAction =
  | { action: 'query' | 'invite' | 'revoke' | 'leave' | 'clear' }
  | { action: 'join'; code: string }
  | { action: 'choose'; personId: string }

export function isRegistrationUuid(value: unknown): value is string {
  return typeof value === 'string' && value !== '00000000-0000-0000-0000-000000000000'
    && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value)
}

export const invitationCode = /^[A-Z2-7]{16}$/

// Never render a secret on a read, a stale receipt, or a one-sided match as mutual.
export function validCompanions(group: RegistrationCompanions, command: CompanionAction, previous: string | undefined, endsAt: string) {
  const { enabled, joined, automatic, revision, rows, expiresAt, code } = group
  if (typeof enabled !== 'boolean' || typeof joined !== 'boolean' || !Array.isArray(rows)
    || (automatic !== undefined && typeof automatic !== 'boolean')
    || (automatic && (!joined || expiresAt !== undefined || code !== undefined))
    || ((joined || revision !== undefined) && !isRegistrationUuid(revision))
    || (!joined && (rows.length || expiresAt !== undefined))
    || (expiresAt !== undefined && !(typeof expiresAt === 'string' && Date.parse(expiresAt) > Date.now()
      && Date.parse(expiresAt) <= Date.parse(endsAt) && Date.parse(expiresAt) - Date.now() < 2 ** 31))
    || (command.action !== 'invite' && code !== undefined)
    || (command.action !== 'query' && (!revision || revision === previous || joined !== (command.action !== 'leave')))) return false

  if (new Set(rows.map(row => row.personId)).size !== rows.length || new Set(rows.map(row => row.label)).size !== rows.length
    || rows.some(row => !isRegistrationUuid(row.personId) || row.label !== '報名 ' + row.personId.slice(0, 8).toUpperCase()
      || typeof row.selected !== 'boolean' || typeof row.mutual !== 'boolean'
      || (row.selected && !enabled) || (row.mutual && !row.selected))) return false
  const selected = rows.filter(row => row.selected)
  if (selected.length > 1) return false
  switch (command.action) {
    case 'invite': return !!expiresAt && typeof code === 'string' && invitationCode.test(code)
    case 'revoke': return !expiresAt
    case 'choose': return selected[0]?.personId === command.personId
    case 'clear': return !selected.length
    case 'join': return rows.length > 0 && !expiresAt && !selected.length
    default: return true
  }
}
