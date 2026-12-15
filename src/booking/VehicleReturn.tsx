import { useEffect, useRef, useState } from 'react'
import { Paperclip, X } from 'lucide-react'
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
  editing: boolean
  setEditing: (open: boolean) => void
  locked: boolean
  onReturned: (receipt: Reservation) => void
  onConflict: () => void
  conflictMessage: string
  retryMessage: string
}

export function VehicleReturn({
  client,
  row,
  t,
  locale,
  proof,
  onProofError,
  editing,
  setEditing,
  locked,
  onReturned,
  onConflict,
  conflictMessage,
  retryMessage,
}: Props) {
  const firstChoice = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (editing) firstChoice.current?.focus()
  }, [editing])
  const [condition, select] = useState<VehicleReturnInput['condition']>()
  const [note, setNote] = useState('')
  const [file, setFile] = useState<File>()
  const invalidFile = !!file && (
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    file.size > 8 * 1024 * 1024 || file.size === 0
  )
  const fileInput = useRef<HTMLInputElement>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  useEffect(() => {
    if (!file || invalidFile || !editing || !URL.createObjectURL) {
      setPreviewUrl('')
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file, invalidFile, editing])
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
  const photoErrorId = 'booking-photo-error-' + row.id
  const returned = row.vehicleReturn
  const isPersonal = client.identity.kind !== 'liff'
  function updateFile(next: File | undefined) {
    setFile(next)
    setPhotoId(undefined)
    setUploadFailed(false)
    setError('')
  }
  const missingCondition = !condition || (condition === 'issue' && !note.trim())
  function needsRecheck(error: unknown) {
    if (onProofError(error)) return true
    if (!(error instanceof BookingError) || error.status !== 409) return false
    setError(conflictMessage)
    onConflict()
    return true
  }
  async function submit(skipPhoto: boolean) {
    if (locked || running.current || missingCondition || (invalidFile && !skipPhoto)) return
    running.current = true
    setBusy(true)
    setError('')
    let attachment = skipPhoto ? undefined : photoId
    try {
      if (file && !skipPhoto && !attachment) {
        try {
          attachment = (await client.uploadReturnPhoto(row.id, file, proof)).photoId
          setPhotoId(attachment)
          setUploadFailed(false)
        } catch (error) {
          if (needsRecheck(error)) return
          setUploadFailed(true)
          setError(t.uploadFailed)
          return
        }
      }
      const receipt = await client.returnVehicle(
        row.id,
        {
          condition,
          ...(condition === 'issue' ? { note: note.trim() } : {}),
          ...(attachment ? { photoId: attachment } : {}),
        },
        proof,
      )
      onReturned(receipt)
    } catch (error) {
      if (!needsRecheck(error)) setError(retryMessage)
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
      <div className="book-return-panel">
        <p>
          {t.returnedAt} · <time dateTime={returned.returnedAt}>{timestamp}</time> · {t.timezone}
        </p>
        <p>
          {t[returned.condition]}
          {returned.note && ' · ' + returned.note}
        </p>
        {returned.photoId &&
          isPersonal &&
          (photoUrl ? (
            <>
              <button type="button" className="book-btn secondary" onClick={() => setPhotoUrl('')}>
                {t.hidePhoto}
              </button>
              <img className="book-return-photo" src={photoUrl} alt={t.viewPhoto} />
            </>
          ) : (
            <button
              type="button"
              className="book-btn secondary"
              disabled={busy || locked}
              onClick={() => void openPhoto()}
            >
              {t.viewPhoto}
            </button>
          ))}
        {error && <p role="alert">{error}</p>}
      </div>
    )
  }
  const allowed = row.canReturn ?? (row.handoffState === 'return_unconfirmed' || (
    (!row.handoffState || row.handoffState === 'not_due') && Date.parse(row.startsAt) <= Date.now()
  ))
  if (row.status !== 'approved' || !allowed) return null
  if (!isPersonal)
    return client.identity.kind === 'liff' && client.identity.profile === 'vehicle' ? (
      <a href="/reservations" target="_blank" rel="noopener noreferrer">
        {t.personalReturn}
      </a>
    ) : null
  if (!editing)
    return (
      <button
        type="button"
        className="book-btn secondary book-return-trigger"
        disabled={locked}
        aria-expanded={false}
        onClick={() => setEditing(true)}
      >
        {t.returnVehicle}
      </button>
    )
  return (
    <>
      <button
        type="button"
        className="book-btn ghost book-return-trigger"
        disabled={busy}
        aria-expanded
        onClick={() => setEditing(false)}
      >
        {t.collapse}
      </button>
      <form
        className="book-return-panel"
        onSubmit={(e) => {
          e.preventDefault()
          void submit(false)
        }}
      >
        <fieldset disabled={busy || locked}>
          <legend>{t.condition}</legend>
          <div className="book-segments">
            {(['normal', 'issue'] as const).map((value) => (
              <label key={value}>
                <input
                  ref={value === 'normal' ? firstChoice : undefined}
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
          </div>
          {condition === 'issue' && (
            <label>
              {t.issueNote}
              <textarea
                className="book-input"
                value={note}
                required
                maxLength={600}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          )}
          <div className="book-photo-tools">
            <label className="book-btn secondary book-file">
              <Paperclip size={16} aria-hidden="true" />
              {t.attachPhoto}
              <input
                ref={fileInput}
                type="file"
                aria-invalid={invalidFile}
                aria-describedby={invalidFile ? photoErrorId : undefined}
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => updateFile(e.target.files?.[0])}
              />
            </label>
            {file && (
              <div className="book-file-chip">
                {previewUrl && <img src={previewUrl} alt="" width="28" height="28" />}
                <span>{file.name}</span>
                <button
                  className="book-btn ghost"
                  type="button"
                  aria-label={t.removePhoto}
                  onClick={() => {
                    if (fileInput.current) fileInput.current.value = ''
                    updateFile(undefined)
                  }}
                >
                  <X size={16} />
                </button>
              </div>
            )}
          </div>
          {invalidFile && <p id={photoErrorId} role="alert">{file?.size === 0 ? t.emptyPhoto : t.photoLimits}</p>}
          {error && <p role="alert">{error}</p>}
          <div className="book-actions">
            <button
              className="book-btn primary"
              type="submit"
              disabled={missingCondition || invalidFile}
            >
              {uploadFailed ? t.photoRetry : t.confirmReturn}
            </button>
            {(uploadFailed || invalidFile) && (
              <button
                type="button"
                className="book-btn secondary"
                disabled={missingCondition}
                onClick={() => void submit(true)}
              >
                {t.withoutPhoto}
              </button>
            )}
            <button type="button" className="book-btn secondary" onClick={() => setEditing(false)}>
              {t.close}
            </button>
          </div>
        </fieldset>
      </form>
    </>
  )
}
