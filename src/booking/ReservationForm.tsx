import { BookingTimeField } from './BookingTimeField'
import { ResourceGallery } from './ResourcePhotos'
import { ResourceFacilities } from './ResourceFacilities'
import { PurposeField } from './PurposeField'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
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
  initialPurpose?: string
  rememberPurpose?: (value: string) => void
  rememberConflict?: (times: LocalWindow) => void
  changing?: Reservation
  manageProof?: string
  setManageProof: (proof: Proof | null) => void
  refreshed: () => void
  success: (r: Reservation) => void
  onUnknownResult: (key: string) => void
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
  initialPurpose,
  rememberPurpose,
  rememberConflict,
  manageProof,
  setManageProof,
  refreshed,
  success,
  onUnknownResult,
  close,
}: Props) {
  const [initial] = useState(() => selectedWindow || initialWindow(changing))
  const [start, setStart] = useState(initial.start)
  const [end, setEnd] = useState(initial.end)
  const [rangeAnchor, setRangeAnchor] = useState('')
  const [dateField, setDateField] = useState<keyof LocalWindow>('start')
  const [visibleMonth, setMonth] = useState(initial.start.slice(0, 7))
  type Field = 'start' | 'end' | 'purpose'
  const form = useRef<HTMLFormElement>(null)
  const [attempted, setAttempted] = useState(false)
  const [focusRequest, focusField] = useState<{ field: Field } | null>(null)
  const [slotError, setSlotError] = useState<'busySlot' | 'elapsed' | null>(null)
  const selectionRead = useRef<AbortController | null>(null)
  const [checkingSelection, setCheckingSelection] = useState(false)
  useEffect(() => () => selectionRead.current?.abort(), [])
  const [availabilityRevision, refreshAvailability] = useState(0)
  useEffect(() => {
    if (focusRequest) {
      const input = form.current?.elements.namedItem(focusRequest.field)
      if (input instanceof HTMLElement) {
        input.focus()
        input.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      }
    }
  }, [focusRequest])
  const [purpose, setPurpose] = useState(initialPurpose || '')
  const [review, setReview] = useState<{ draft: Draft; key: string } | null>(null)
  const [proof, setProof] = useState<Proof | null>(null)
  const [recipient, setRecipient] = useState(maskedEmail || '')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [unavailable, setUnavailable] = useState(false)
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
    !changing && (client.identity.kind === 'guest' || resource.requiresEmailVerification === true)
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
      setSlotError(matchesError(cause, 409, 'resource_time_conflict') ? 'busySlot' : 'elapsed')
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
    if (matchesError(cause, 409, 'vehicle_unavailable')) {
      forgetReview()
      setUnavailable(true)
      refreshAvailability((revision) => revision + 1)
      return
    }
    if (matchesError(cause, 428, 'policy_acceptance_required')) setLegal(true)
    if (cause instanceof BookingError && [403, 404, 409, 412, 422].includes(cause.status)) {
      forgetReview()
      if (matchesError(cause, 409, 'policy_changed') || cause.status === 412) refreshed()
    }
    setError(bookingFeedback(cause, t, text, text.requestFailed))
  }
  const startMs = Date.parse(start + ':00+08:00')
  const endMs = Date.parse(end + ':00+08:00')
  function cachedOverlap(from: string, to: string) {
    if (changing || !from || to <= from) return false
    const first = Date.parse(from + ':00+08:00')
    const last = Date.parse(to + ':00+08:00')
    return Array.from(availability.months || []).some(([month, slots]) =>
      month >= from.slice(0, 7) && month <= to.slice(0, 7) &&
      slots.some((slot) => overlaps(slot, first, last)),
    )
  }
  const knownOverlap = cachedOverlap(start, end)
  const suspended = !!availability.current?.suspended || unavailable
  const blocked = suspended || !!knownOverlap || (!changing && slotError === 'busySlot')
  const offerAlternatives = (blocked || !!slotError) && !!rememberConflict
  // Publish the recovery window before either back control becomes interactive.
  useLayoutEffect(() => {
    if (offerAlternatives && start && end) rememberConflict({ start, end })
  }, [offerAlternatives, start, end, rememberConflict])
  // Compare the Taipei civil minutes displayed by the booking controls.
  const original = changing && initialWindow(changing)
  const originalWindow = original && start === original.start && end === original.end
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
  async function updateWindow(nextStart: string, nextEnd: string, pickedDates = false) {
    const previousRead = selectionRead.current
    previousRead?.abort()
    selectionRead.current = null
    setCheckingSelection(false)
    setStart(nextStart)
    setEnd(nextEnd)
    setRangeAnchor('')
    setError('')
    if (nextStart !== start || nextEnd !== end) setSlotError(null)

    const cachedBusy = cachedOverlap(nextStart, nextEnd)
    if (changing || (!pickedDates && !blocked && !cachedBusy && !previousRead)) return
    const errors = windowErrors({ start: nextStart, end: nextEnd }, t)
    if (errors.start || errors.end) return

    const controller = new AbortController()
    selectionRead.current = controller
    setCheckingSelection(true)
    const from = iso(nextStart)
    const to = iso(nextEnd)
    try {
      const result = await client.availability(resource, from, to, controller.signal)
      if (controller.signal.aborted) return
      const first = Date.parse(from)
      const last = Date.parse(to)
      const busy = result.busyIntervals.some((slot) => overlaps(slot, first, last))
      setSlotError(busy ? 'busySlot' : null)
      if (busy !== cachedBusy) refreshAvailability((revision) => revision + 1)
    } catch (cause) {
      if (!controller.signal.aborted) fail(cause)
    } finally {
      if (!controller.signal.aborted) {
        selectionRead.current = null
        setCheckingSelection(false)
      }
    }
  }
  function updateStart(value: string, nextEnd = end) {
    void updateWindow(value, nextEnd)
    setDateField('start')
    if (value) setMonth(value.slice(0, 7))
  }
  function updateEnd(value: string) {
    void updateWindow(start, value)
    const showEndDay = value.slice(0, 10) > start.slice(0, 10)
    setDateField(showEndDay ? 'end' : 'start')
    const day = showEndDay ? value : start
    if (day) setMonth(day.slice(0, 7))
  }
  function selectRange(first: string, last: string) {
    void updateWindow(
      first + 'T' + (start.slice(11) || '09:00'),
      last + 'T' + (end.slice(11) || '10:00'),
      true,
    )
    setDateField(first === last ? 'start' : 'end')
    setMonth(last.slice(0, 7))
  }
  function fieldProps(field: Field) {
    const invalid = !!fieldError(field)
    return {
      id: 'booking-' + field,
      name: field,
      required: true,
      'aria-invalid': invalid,
      'aria-describedby':
        [field === 'purpose' && 'booking-purpose-count', invalid && 'booking-' + field + '-error']
          .filter(Boolean)
          .join(' ') || undefined,
    }
  }
  function fieldError(field: Field) {
    return (
      (attempted && validate()[field]) ||
      (field === 'start' && (slotError ? t[slotError] : knownOverlap && t.busySlot)) ||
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
    if (pending || checkingSelection || rangeAnchor || blocked) return
    setAttempted(true)
    const errors = validate()
    const first = (['start', 'end', 'purpose'] as const).find((field) => errors[field])
    if (first) {
      focusField({ field: first })
      return
    }
    setSlotError(null)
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
      if (!changing && availability.busyIntervals.some((slot) => overlaps(slot, startMs, endMs))) {
        refreshAvailability((revision) => revision + 1)
        setSlotError('busySlot')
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
    if ((needsCode && !proof) || (changing && client.identity.kind === 'guest' && !manageProof))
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
      if (client.identity.kind === 'liff' && matchesError(cause, 503, 'booking_result_unknown')) {
        onUnknownResult(review.key)
        return
      }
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
        <a target="_blank" rel="noopener noreferrer" href={accountOrigin() + '/profile'}>
          {t.verifyEmail}
        </a>
      )}
    </>
  )
  return (
    <section className={review ? 'book-detail book-detail--review' : 'book-detail'}>
      <button
        className="book-btn ghost book-back"
        disabled={pending}
        onClick={review ? forgetReview : close}
      >
        ← {t.close}
      </button>
      <div className="book-title-row">
        <h1>{review ? t.review : resource.name}</h1>
        {!review && resource.approvalMode === 'manual' && <span>{t.reviewRequired}</span>}
      </div>
      <div className="book-facilities">
        <ResourceFacilities resource={resource} t={t} />
        {resource.usageNotes && <p>{resource.usageNotes}</p>}
      </div>
      {changing && <p className="book-muted-note">
        {describe(changing.startsAt, changing.endsAt, locale)} · {t.timezone} · <span>{t.keep}</span>
      </p>}
      {!review ? (
        <fieldset disabled={pending} className="book-columns">
          <div className="book-detail-media">
            <ResourceGallery resource={resource} client={client} label={t.photo} />
            <Calendar
              client={client} resource={resource}
              availability={availability}
              locale={locale}
              t={t}
              loadFailed={text.retry}
              startDay={start.slice(0, 10)}
              endDay={end.slice(0, 10)}
              dateField={dateField}
              anchor={rangeAnchor}
              setAnchor={setRangeAnchor}
              visibleMonth={visibleMonth}
              setMonth={setMonth}
              select={selectRange}
              changing={!!changing}
              loading={text.loading}
              preferredStart={startMs}
              preferredEnd={endMs}
              onPickSlot={(choice) => {
                if (choice.field === 'end') {
                  updateEnd(taipeiInput(choice.at))
                  focusField({ field: 'end' })
                } else {
                  if (choice.field === 'window') updateStart(taipeiInput(choice.start), taipeiInput(choice.end))
                  else updateStart(taipeiInput(choice.at))
                  focusField({ field: 'start' })
                }
              }}
            />
          </div>
          <form ref={form} noValidate onSubmit={preview} className="book-form">
            <h2>{changing ? t.reschedule : text.requestTitle}</h2>

            <BookingTimeField {...fieldProps('start')} value={start} onChange={updateStart} t={t}
              label={resource.kind === 'vehicle' ? t.pickup : text.start} />
            {errorHint('start')}
            <BookingTimeField {...fieldProps('end')} value={end} onChange={updateEnd} t={t}
              label={resource.kind === 'vehicle' ? t.dropoff : text.end} />
            {errorHint('end')}
            <div className="book-durations">
              {[1, 2, 4, 6, 12].map((hours) => (
                <button
                  key={hours}
                  type="button"
                  disabled={!Number.isFinite(startMs)}
                  aria-label={new Intl.NumberFormat(locale, {
                    style: 'unit',
                    unit: 'hour',
                    unitDisplay: 'long',
                  }).format(hours)}
                  aria-pressed={endMs - startMs === hours * 3600000}
                  onClick={() => updateEnd(taipeiInput(startMs + hours * 3600000))}
                >
                  +{hours}h
                </button>
              ))}
            </div>
            {!changing && (
              <div>
                <label htmlFor="booking-purpose">{text.purpose}</label>
                <PurposeField client={client} acceptLabel={t.usePurpose}
                  rows={3}
                  className="book-input"
                  {...fieldProps('purpose')}
                  value={purpose}
                  update={(value) => {
                    setPurpose(value)
                    rememberPurpose?.(value)
                  }}
                />
              </div>
            )}
            {!changing && (
              <small id="booking-purpose-count">
                {purposeLength} / {purposeLimit}
              </small>
            )}
            {errorHint('purpose')}
            {feedback}
            {suspended && (
              <div role="alert">
                {t.vehicleUnavailable}
                {unavailable && (
                  <button className="book-btn secondary" type="button" onClick={() => {
                    setUnavailable(false)
                    availability.retry()
                  }}>{text.retry}</button>
                )}
              </div>
            )}
            {offerAlternatives && (
              <button type="button" className="book-btn secondary"
                onClick={close}>
                {t.findAnother}
              </button>
            )}
            <button className="book-btn primary" disabled={pending || checkingSelection || !!rangeAnchor || blocked || !resource.approvalMode}>
              {t.review}
            </button>
            {resource.approvalMode === 'manual' && (
              <small className="book-footnote">{t.pendingShort}</small>
            )}
            {!resource.approvalMode && <small>{t.unknown}</small>}
          </form>
        </fieldset>
      ) : (
        <div className="book-review">
          <dl className="book-summary-list">
            <div>
              <dt>{t.itemLabel}</dt>
              <dd>
                {resource.name}
                {resource.approvalMode === 'manual' && <small> · {t.reviewRequired}</small>}
              </dd>
            </div>
            <div>
              <dt>{t.windowLabel}</dt>
              <dd>
                {describe(review.draft.startsAt, review.draft.endsAt, locale)} · {t.timezone}
              </dd>
            </div>
            {review.draft.purpose && (
              <div>
                <dt>{t.purposeLabel}</dt>
                <dd>{review.draft.purpose}</dd>
              </div>
            )}
            {resource.approvalMode === 'manual' && recipient && (
              <div>
                <dt>{t.recipient}</dt>
                <dd>{recipient}</dd>
              </div>
            )}
          </dl>
          {changing && client.identity.kind === 'guest' && !manageProof && (
            <EmailCheck
              embedded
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
              embedded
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
          {resource.approvalMode === 'manual' && <small>{t.pendingShort}</small>}
          <div className="book-actions">
            <button
              type="button"
              disabled={
                pending ||
                (needsCode && !proof) ||
                (!!changing && client.identity.kind === 'guest' && !manageProof)
              }
              className="book-btn primary"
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
            <button className="book-btn secondary" disabled={pending} onClick={forgetReview}>
              {t.back}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
