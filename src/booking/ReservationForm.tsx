import { useEffect, useState, type FormEvent } from 'react'
import type { Messages } from '../i18n/messages'
import { accountOrigin, legalReviewUrl } from '../lib/booking-destination'
import { Calendar } from './Calendar'
import { EmailCheck } from './EmailCheck'
import { mask, type BookingLabels } from './messages'
import { describe, iso, taipeiDate } from './time'
import {
  BookingClient,
  BookingError,
  type Draft,
  type Proof,
  type Reservation,
  type Resource,
} from './transport'

interface Props {
  client: BookingClient
  resource: Resource
  locale: string
  t: BookingLabels
  text: Messages['resources']
  maskedEmail?: string
  changing?: Reservation
  manageProof?: string
  refreshed: () => void
  success: (r: Reservation) => void
  close: () => void
}
export function ReservationForm({
  client,
  resource,
  locale,
  t,
  text,
  maskedEmail,
  changing,
  manageProof,
  refreshed,
  success,
  close,
}: Props) {
  const today = taipeiDate()
  const [start, setStart] = useState(today + 'T09:00')
  const [end, setEnd] = useState(today + 'T10:00')
  const [purpose, setPurpose] = useState('')
  const [review, setReview] = useState<{ draft: Draft; key: string } | null>(
    null,
  )
  const [proof, setProof] = useState<Proof | null>(null)
  const [recipient, setRecipient] = useState(maskedEmail || '')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [legal, setLegal] = useState(false)
  const [checkAddress, setCheckAddress] = useState(false)
  const needsCode =
    !changing &&
    (client.identity.kind === 'guest' ||
      resource.requiresEmailVerification === true)
  useEffect(() => {
    setRecipient(maskedEmail || '')
  }, [maskedEmail])
  const forgetReview = () => {
    setReview(null)
    setProof(null)
    setError('')
  }
  const fail = (cause: unknown) => {
    const code = cause instanceof BookingError ? cause.code : ''
    if (code === 'policy_acceptance_required') setLegal(true)
    if (code === 'booking_email_verification_required') {
      setProof(null)
      setError(t.expired)
      return
    }
    if (code === 'policy_changed') {
      forgetReview()
      refreshed()
      setError(text.policyChanged)
      return
    }
    if (
      cause instanceof BookingError &&
      [403, 404, 409, 412, 422].includes(cause.status)
    ) {
      forgetReview()
      if (cause.status === 412) refreshed()
    }
    setError(
      code.includes('quota') || code.includes('limit_reached')
        ? t.quota
        : cause instanceof BookingError && cause.status === 409
          ? text.conflict
          : cause instanceof BookingError && cause.status === 403
            ? text.noLongerEligible
            : text.requestFailed,
    )
  }
  async function preview(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    let from: string, to: string
    try {
      from = iso(start)
      to = iso(end)
    } catch {
      setError(t.invalid)
      return
    }
    if (
      Date.parse(from) <= Date.now() ||
      to <= from ||
      (!changing && !purpose.trim())
    ) {
      setError(t.invalid)
      return
    }
    if (!resource.approvalMode) {
      setError(t.unknown)
      return
    }
    setPending(true)
    setError('')
    setCheckAddress(false)
    try {
      const availability = await client.availability(resource, from, to)
      if (
        !changing &&
        (availability.busyIntervals || []).some(
          (s) =>
            Date.parse(s.startsAt) < Date.parse(to) &&
            Date.parse(s.endsAt) > Date.parse(from),
        )
      ) {
        setError(text.conflict)
        return
      }
      const address = availability.maskedEmail || recipient
      setRecipient(address)
      if (
        resource.approvalMode === 'manual' &&
        !address &&
        !needsCode &&
        client.identity.kind !== 'guest'
      ) {
        setCheckAddress(true)
        return
      }
      setReview({
        draft: {
          purpose: purpose.trim(),
          startsAt: from,
          endsAt: to,
          expectedApprovalMode: resource.approvalMode,
        },
        key: crypto.randomUUID(),
      })
    } catch (cause) {
      fail(cause)
    } finally {
      setPending(false)
    }
  }
  async function submit() {
    if (!review || pending) return
    if (needsCode && (!proof || Date.parse(proof.expiresAt) <= Date.now())) {
      setProof(null)
      setError(t.expired)
      return
    }
    setPending(true)
    setError('')
    try {
      const { startsAt, endsAt, expectedApprovalMode } = review.draft
      const r = changing
        ? await client.change(changing, review.key, manageProof, {
            startsAt,
            endsAt,
            expectedApprovalMode,
          })
        : await client.reserve(resource, review.draft, review.key, proof?.proof)
      success(r)
    } catch (cause) {
      fail(cause)
    } finally {
      setPending(false)
    }
  }
  return (
    <section className="book-detail">
      <button className="book-back" onClick={close}>
        ← {t.close}
      </button>
      <h2>{resource.name}</h2>
      <p>
        {resource.approvalMode === 'manual'
          ? text.reviewPolicy
          : resource.approvalMode === 'automatic'
            ? text.instantPolicy
            : t.unknown}
      </p>
      {changing && <p>{t.keep}</p>}
      {error && (
        <p className="book-error" role="alert">
          {error}
        </p>
      )}
      {legal && client.identity.kind !== 'liff' && (
        <a href={legalReviewUrl('/resources/' + resource.key)}>{t.seeLegal}</a>
      )}
      {checkAddress && (
        <a href={accountOrigin() + '/profile'}>{t.verifyEmail}</a>
      )}
      {!review ? (
        <div className="book-columns">
          <Calendar
            client={client}
            resource={resource}
            locale={locale}
            t={t}
            loadFailed={text.retry}
            select={(day) => {
              setStart(day + 'T' + start.slice(11))
              setEnd(day + 'T' + end.slice(11))
            }}
          />
          <form onSubmit={preview} className="book-form">
            <h3>{changing ? t.reschedule : text.requestTitle}</h3>
            <p>{t.timezone}</p>
            <label>
              {text.start}
              <input
                required
                type="datetime-local"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </label>
            <label>
              {text.end}
              <input
                required
                type="datetime-local"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </label>
            {!changing && (
              <label>
                {text.purpose}
                <input
                  required
                  maxLength={600}
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                />
              </label>
            )}
            <button disabled={pending || !resource.approvalMode}>
              {t.review}
            </button>
          </form>
        </div>
      ) : (
        <div className="book-review">
          <h3>{t.review}</h3>
          <p>
            {describe(review.draft.startsAt, review.draft.endsAt, locale)} ·{' '}
            {t.timezone}
          </p>
          {review.draft.purpose && <p>{review.draft.purpose}</p>}
          {resource.approvalMode === 'manual' && recipient && (
            <p>
              {t.recipient} <b>{recipient}</b>
            </p>
          )}
          {needsCode && !proof && (
            <EmailCheck
              client={client}
              labels={t}
              errorText={text.requestFailed}
              draft={{
                ...review.draft,
                resourceId: resource.id,
                resourceKey: resource.key,
              }}
              onProof={(p, email) => {
                setProof(p)
                if (email) setRecipient(mask(email))
                setError('')
              }}
            />
          )}
          {proof && <p role="status">{t.proof}</p>}
          <div className="book-actions">
            <button
              type="button"
              disabled={pending || (needsCode && !proof)}
              onClick={() => void submit()}
            >
              {t.confirm}
            </button>
            <button
              className="secondary"
              disabled={pending}
              onClick={forgetReview}
            >
              {t.back}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
