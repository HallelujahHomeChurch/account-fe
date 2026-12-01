import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Messages } from '../i18n/messages'
import { accountOrigin, legalReviewUrl } from '../lib/booking-destination'
import { bookingFeedback, matchesError } from './feedback'
import { useMonthAvailability } from './useMonthAvailability'
import { Calendar } from './Calendar'
import { EmailCheck } from './EmailCheck'
import { mask, type BookingLabels } from './messages'
import {
  describe,
  initialWindow,
  iso,
  overlaps,
  taipeiInput,
  windowErrors,
  type LocalWindow,
} from './time'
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
  selectedWindow?: LocalWindow
  changing?: Reservation
  manageProof?: string
  setManageProof: (proof: Proof | null) => void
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
  selectedWindow,
  manageProof,
  setManageProof,
  refreshed,
  success,
  close,
}: Props) {
  const [initial] = useState(() => selectedWindow || initialWindow(changing))
  const [start, setStart] = useState(initial.start)
  const [end, setEnd] = useState(initial.end)
  const [visibleMonth, setMonth] = useState(initial.start.slice(0, 7))
  type Field = 'start' | 'end' | 'purpose'
  const form = useRef<HTMLFormElement>(null)
  const [attempted, setAttempted] = useState(false)
  const [focusRequest, focusField] = useState<{ field: Field } | null>(null)
  const [slotError, setSlotError] = useState('')
  const [availabilityRevision, refreshAvailability] = useState(0)
  useEffect(() => {
    if (focusRequest) {
      const input = form.current?.elements.namedItem(focusRequest.field)
      if (input instanceof HTMLInputElement) {
        input.focus()
        input.scrollIntoView?.({ block: 'center', inline: 'nearest' })
      }
    }
  }, [focusRequest])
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
  const availability = useMonthAvailability(
    client,
    resource,
    visibleMonth,
    availabilityRevision,
    !review,
  )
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
    if (
      matchesError(cause, 409, 'resource_time_conflict') ||
      matchesError(cause, 409, 'reservation_start_elapsed')
    ) {
      forgetReview()
      refreshAvailability((x) => x + 1)
      setSlotError(bookingFeedback(cause, t, text, text.conflict))
      focusField({ field: 'start' })
      return
    }
    if (matchesError(cause, 428, 'booking_email_verification_required')) {
      if (changing && client.identity.kind === 'guest') setManageProof(null)
      else setProof(null)
    }
    if (matchesError(cause, 428, 'verified_review_contact_required')) {
      forgetReview()
      setRecipient('')
      setCheckAddress(true)
    }
    if (matchesError(cause, 428, 'policy_acceptance_required')) setLegal(true)
    if (
      cause instanceof BookingError &&
      [403, 404, 409, 412, 422].includes(cause.status)
    ) {
      forgetReview()
      if (matchesError(cause, 409, 'policy_changed') || cause.status === 412)
        refreshed()
    }
    setError(bookingFeedback(cause, t, text, text.requestFailed))
  }
  const startMs = Date.parse(start + ':00+08:00')
  const endMs = Date.parse(end + ':00+08:00')
  const knownOverlap =
    !changing &&
    endMs > startMs &&
    availability.current?.slots?.some((slot) => overlaps(slot, startMs, endMs))
  // Compare the Taipei civil minutes displayed by the two datetime-local controls.
  const originalWindow =
    changing && start === initial.start && end === initial.end
  const trimmedPurpose = purpose.trim()
  const purposeLength = Array.from(trimmedPurpose).length
  const purposeLimit = 600
  const validate = () => {
    const errors = windowErrors({ start, end }, t)
    return {
      ...errors,
      start: errors.start || (originalWindow ? t.changeWindow : ''),
      purpose: changing
        ? ''
        : !trimmedPurpose
          ? t.purposeRequired
          : purposeLength > purposeLimit
            ? t.purposeLimit
            : '',
    }
  }
  function updateStart(value: string) {
    setStart(value)
    setSlotError('')
    if (/^\d{4}-(0[1-9]|1[0-2])-/.test(value)) setMonth(value.slice(0, 7))
  }
  function selectDay(day: string) {
    const newStart = day + 'T' + (start.slice(11) || '09:00')
    const duration = endMs > startMs ? endMs - startMs : 3600000
    updateStart(newStart)
    setEnd(taipeiInput(Date.parse(iso(newStart)) + duration))
  }
  function fieldProps(field: Field) {
    const invalid = !!fieldError(field)
    return {
      id: 'booking-' + field,
      name: field,
      required: true,
      'aria-invalid': invalid,
      'aria-describedby':
        [
          field === 'purpose' && 'booking-purpose-count',
          invalid && 'booking-' + field + '-error',
        ]
          .filter(Boolean)
          .join(' ') || undefined,
    }
  }
  function fieldError(field: Field) {
    return (
      (attempted && validate()[field]) ||
      (field === 'start' && (slotError || (knownOverlap && t.busySlot))) ||
      ''
    )
  }
  function errorHint(field: Field) {
    const message = fieldError(field)
    return (
      message && (
        <p
          className="book-field-error"
          role={field === 'start' && slotError ? 'alert' : undefined}
          id={'booking-' + field + '-error'}
        >
          {message}
        </p>
      )
    )
  }
  async function preview(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    setAttempted(true)
    const errors = validate()
    const first = (['start', 'end', 'purpose'] as const).find(
      (field) => errors[field],
    )
    if (first) {
      focusField({ field: first })
      return
    }
    setSlotError('')
    const from = iso(start),
      to = iso(end)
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
        (availability.busyIntervals || []).some((s) =>
          overlaps(s, startMs, endMs),
        )
      ) {
        refreshAvailability((x) => x + 1)
        setSlotError(t.busySlot)
        focusField({ field: 'start' })
        return
      }
      const address = availability.maskedEmail || recipient
      setRecipient(address)
      if (
        client.identity.kind !== 'guest' &&
        !address &&
        (resource.approvalMode === 'manual' || needsCode)
      ) {
        setCheckAddress(true)
        return
      }
      setReview({
        draft: {
          purpose: trimmedPurpose,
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
    if (
      (needsCode && !proof) ||
      (changing && client.identity.kind === 'guest' && !manageProof)
    )
      return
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
  const feedback = (
    <>
      {error && (
        <p className="book-error" role="alert">
          {error}
        </p>
      )}
      {legal && accountOrigin() && (
        <a
          target="_blank"
          rel="noopener noreferrer"
          href={legalReviewUrl('/resources/' + resource.key)}
        >
          {t.seeLegal}
        </a>
      )}
      {checkAddress && accountOrigin() && (
        <a
          target="_blank"
          rel="noopener noreferrer"
          href={accountOrigin() + '/profile'}
        >
          {t.verifyEmail}
        </a>
      )}
    </>
  )
  return (
    <section className="book-detail">
      <button className="book-back" onClick={close}>
        ← {t.close}
      </button>
      <h1>{resource.name}</h1>
      <p>
        {resource.approvalMode === 'manual'
          ? t.pendingPolicy
          : resource.approvalMode === 'automatic'
            ? text.instantPolicy
            : t.unknown}
      </p>
      {changing && <p>{t.keep}</p>}
      {!review ? (
        <fieldset disabled={pending} className="book-columns">
          <Calendar
            availability={availability}
            locale={locale}
            t={t}
            loadFailed={text.retry}
            day={start.slice(0, 10)}
            visibleMonth={visibleMonth}
            setMonth={setMonth}
            select={selectDay}
            changing={!!changing}
            loading={text.loading}
            preferredStart={startMs}
            duration={endMs - startMs}
            onPickWindow={(from, to) => {
              updateStart(taipeiInput(from))
              setEnd(taipeiInput(to))
              focusField({ field: 'start' })
            }}
          />
          <form ref={form} noValidate onSubmit={preview} className="book-form">
            <h2>{changing ? t.reschedule : text.requestTitle}</h2>
            <p>{t.timezone}</p>
            <label htmlFor="booking-start">
              {resource.kind === 'vehicle' ? t.pickup : text.start}
              <input
                {...fieldProps('start')}
                type="datetime-local"
                value={start}
                onChange={(e) => updateStart(e.target.value)}
              />
            </label>
            {errorHint('start')}
            <label htmlFor="booking-end">
              {resource.kind === 'vehicle' ? t.dropoff : text.end}
              <input
                {...fieldProps('end')}
                type="datetime-local"
                value={end}
                onChange={(e) => {
                  setEnd(e.target.value)
                  setSlotError('')
                }}
              />
            </label>
            {errorHint('end')}
            {!changing && (
              <label htmlFor="booking-purpose">
                {text.purpose}
                <input
                  {...fieldProps('purpose')}
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                />
              </label>
            )}
            {!changing && (
              <small id="booking-purpose-count">
                {purposeLength} / {purposeLimit}
              </small>
            )}
            {errorHint('purpose')}
            {feedback}
            <button disabled={pending || !resource.approvalMode}>
              {t.review}
            </button>
          </form>
        </fieldset>
      ) : (
        <div className="book-review">
          <h2>{t.review}</h2>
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
          {changing && client.identity.kind === 'guest' && !manageProof && (
            <EmailCheck
              client={client}
              labels={t}
              text={text}
              errorText={text.requestFailed}
              onProof={(p) => {
                setManageProof(p)
                setError('')
              }}
            />
          )}
          {needsCode && !proof && (
            <EmailCheck
              client={client}
              labels={t}
              text={text}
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
          {feedback}
          <div className="book-actions">
            <button
              type="button"
              disabled={
                pending ||
                (needsCode && !proof) ||
                (!!changing && client.identity.kind === 'guest' && !manageProof)
              }
              onClick={() => void submit()}
            >
              {changing
                ? review.draft.expectedApprovalMode === 'automatic'
                  ? t.moveNow
                  : t.requestMove
                : review.draft.expectedApprovalMode === 'automatic'
                  ? t.bookNow
                  : t.requestApproval}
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
