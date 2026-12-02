import { useEffect, useRef, useState } from 'react'
import type { BookingLabels } from './messages'
import {
  BookingClient,
  BookingError,
  type Reservation,
  type VehicleReturnInput,
} from './transport'

interface Props {
  client: BookingClient
  row: Reservation
  t: BookingLabels
  locale: string
  proof?: string
  onProofError: (error: unknown) => boolean
  onReturned: () => void
  retryMessage: string
}

export function VehicleReturn({
  client,
  row,
  t,
  locale,
  proof,
  onProofError,
  onReturned,
  retryMessage,
}: Props) {
  const [editing, setEditing] = useState(false)
  const [condition, select] = useState<VehicleReturnInput['condition']>()
  const [note, setNote] = useState('')
  const [file, setFile] = useState<File>()
  const [photoId, setPhotoId] = useState<string>()
  const [uploadFailed, setUploadFailed] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [photoUrl, setPhotoUrl] = useState('')
  const running = useRef(false)
  const read = useRef<AbortController | null>(null)
  useEffect(() => () => read.current?.abort(), [])
  useEffect(
    () => () => {
      if (photoUrl) URL.revokeObjectURL(photoUrl)
    },
    [photoUrl],
  )
  const returned = row.vehicleReturn
  const isPersonal = client.identity.kind !== 'liff'
  async function submit(skipPhoto: boolean) {
    if (
      running.current ||
      !condition ||
      (condition === 'issue' && !note.trim())
    )
      return
    running.current = true
    setBusy(true)
    setError('')
    let attachment = skipPhoto ? undefined : photoId
    try {
      if (file && !skipPhoto && !attachment) {
        if (
          !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
          file.size > 8 * 1024 * 1024 ||
          !file.size
        ) {
          setError(t.photoLimits)
          setUploadFailed(true)
          return
        }
        try {
          attachment = (await client.uploadReturnPhoto(row.id, file, proof))
            .photoId
          setPhotoId(attachment)
          setUploadFailed(false)
        } catch (error) {
          if (onProofError(error)) return
          setUploadFailed(true)
          setError(t.uploadFailed)
          return
        }
      }
      await client.returnVehicle(
        row.id,
        {
          condition,
          ...(condition === 'issue' ? { note: note.trim() } : {}),
          ...(attachment ? { photoId: attachment } : {}),
        },
        proof,
      )
      onReturned()
    } catch (error) {
      if (!onProofError(error)) setError(retryMessage)
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  async function openPhoto() {
    read.current?.abort()
    const controller = new AbortController()
    read.current = controller
    setBusy(true)
    setError('')
    try {
      const blob = await client.getReturnPhoto(row.id, proof, controller.signal)
      if (!controller.signal.aborted) setPhotoUrl(URL.createObjectURL(blob))
    } catch (err) {
      if (!controller.signal.aborted && !onProofError(err))
        setError(
          err instanceof BookingError && err.code === 'photo_scan_pending'
            ? t.photoPending
            : retryMessage,
        )
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  if (returned) {
    const timestamp = new Intl.DateTimeFormat(locale, {
      timeZone: 'Asia/Taipei',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(returned.returnedAt))
    return (
      <div className="book-return">
        <p>
          {t.returnedAt} ·{' '}
          <time dateTime={returned.returnedAt}>{timestamp}</time> · {t.timezone}
        </p>
        <p>
          {t[returned.condition]}
          {returned.note && ' · ' + returned.note}
        </p>
        {returned.photoId &&
          isPersonal &&
          (photoUrl ? (
            <img src={photoUrl} alt={t.viewPhoto} />
          ) : (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void openPhoto()}
            >
              {t.viewPhoto}
            </button>
          ))}
        {error && <p role="alert">{error}</p>}
      </div>
    )
  }
  if (row.status !== 'approved' || Date.parse(row.startsAt) > Date.now())
    return null
  if (!isPersonal)
    return client.identity.kind === 'liff' &&
      client.identity.profile === 'vehicle' ? (
      <a href="/reservations" target="_blank" rel="noopener noreferrer">
        {t.personalReturn}
      </a>
    ) : null
  if (!editing)
    return (
      <button type="button" onClick={() => setEditing(true)}>
        {t.returnVehicle}
      </button>
    )
  return (
    <form
      className="book-form book-return"
      onSubmit={(e) => {
        e.preventDefault()
        void submit(false)
      }}
    >
      <fieldset disabled={busy}>
        <legend>{t.condition}</legend>
        {(['normal', 'issue'] as const).map((value) => (
          <label key={value}>
            <input
              type="radio"
              name={'condition-' + row.id}
              value={value}
              required
              checked={condition === value}
              onChange={() => select(value)}
            />
            {t[value]}
          </label>
        ))}
        {condition === 'issue' && (
          <label>
            {t.issueNote}
            <textarea
              value={note}
              required
              maxLength={600}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        )}
        <label>
          {t.attachPhoto}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              setFile(e.target.files?.[0])
              setPhotoId(undefined)
              setUploadFailed(false)
              setError('')
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="book-actions">
          <button
            type="submit"
            disabled={!condition || (condition === 'issue' && !note.trim())}
          >
            {uploadFailed ? t.photoRetry : t.confirmReturn}
          </button>
          {uploadFailed && (
            <button
              type="button"
              className="secondary"
              onClick={() => void submit(true)}
            >
              {t.withoutPhoto}
            </button>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => setEditing(false)}
          >
            {t.close}
          </button>
        </div>
      </fieldset>
    </form>
  )
}
