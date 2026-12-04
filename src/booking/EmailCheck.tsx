import { bookingFeedback, matchesError } from './feedback'
import { accountOrigin } from '../lib/booking-destination'
import type { Messages } from '../i18n/messages'
import { useState, type FormEvent } from 'react'
import {
  BookingClient,
  type Challenge,
  type EmailDraft,
  type Proof,
} from './transport'
import { mask, type BookingLabels } from './messages'

interface Props {
  client: BookingClient
  labels: BookingLabels
  text: Messages['resources']
  errorText: string
  embedded?: boolean
  draft?: EmailDraft
  onProof: (proof: Proof, email: string) => void
}
export function EmailCheck({
  client,
  labels: t,
  embedded,
  draft,
  onProof,
  errorText,
  text,
}: Props) {
  const [email, setEmail] = useState('')
  const address =
    client.identity.kind === 'member' ? client.identity.verifiedEmail || '' : email.trim()
  const [code, setCode] = useState('')
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [needsContact, setNeedsContact] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    setPending(true)
    setError('')
    try {
      if (challenge)
        onProof(await client.verify(challenge.challengeId, code.trim(), draft), address)
      else setChallenge(await client.emailChallenge(address, draft))
    } catch (cause) {
      setNeedsContact(matchesError(cause, 428, 'verified_review_contact_required'))
      setError(bookingFeedback(cause, t, text, errorText))
    } finally {
      setPending(false)
    }
  }
  return (
    <form
      className={'book-verification' + (embedded ? ' book-verification--embedded' : ' book-card')}
      onSubmit={submit}
    >
      <h3>{t.verify}</h3>
      {client.identity.kind === 'member' && address && (
        <p>
          {t.email} · {mask(address)}
        </p>
      )}
      {client.identity.kind === 'guest' && (
        <label>
          {t.email}
          <input
            className="book-input"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            readOnly={!!challenge}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
      )}
      {challenge && (
        <>
          <p role="status">{t.codeSent}</p>
          <label>
            {t.code}
            <input
              className="book-input"
              autoComplete="one-time-code"
              inputMode="numeric"
              required
              maxLength={16}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {needsContact && accountOrigin() && (
        <a href={accountOrigin() + '/profile'} target="_blank" rel="noopener noreferrer">
          {t.verifyEmail}
        </a>
      )}
      <div className="book-actions">
        <button className="book-btn secondary" type="submit" disabled={pending}>
          {challenge ? t.check : t.send}
        </button>
        {challenge && (
          <button
            type="button"
            className="book-btn ghost"
            disabled={pending}
            onClick={() => {
              setChallenge(null)
              setCode('')
              setError('')
            }}
          >
            {t.back}
          </button>
        )}
      </div>
    </form>
  )
}
