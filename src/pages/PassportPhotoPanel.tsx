import { memberCardMessages } from '../i18n/member-cards'
import { scanCopy } from '../i18n/passport-scan'
import { PassportScan } from '../components/PassportScan'
import type { PassportReading } from '../lib/passport-mrz'
import { AlertDialog, Button, Dialog, FileUploadField, Input, Label, TextField } from '@hallelujahhomechurch/ui'
import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { useLocale } from '../i18n/locale-context'
import { selfProfileMessages } from '../i18n/self-profile'
import { preparePassportPhoto } from '../lib/prepare-passport-photo'
import { passportPhotoMessages } from '../i18n/passport-photo'
import { sectionMessages } from '../i18n/sections'
import { MemberDetailsError, validPhotoFile, type PassportPhotoClient, type PhotoAction } from '../lib/member-details'

export type PhotoClearState = { version?: string; busy: boolean }
export type PhotoClearHandle = { matches: (version: string) => boolean; remove: () => void }
export type PhotoClearControls = {
  onPhotoState: (state: PhotoClearState) => void
  handle: Ref<PhotoClearHandle>
}

type PhotoPanelProps = {
  clearControls?: PhotoClearControls
  client: PassportPhotoClient
  person: string
  onLocked: () => void
  selfService?: boolean
  apply?: (reading:PassportReading)=>void
  scanDisabled?: boolean
  scanRevision?: number
  paused?: boolean
  onDirty?: (dirty: boolean) => void
}
type Problem = 'failed' | 'changed' | 'invalid' | 'unknown' | 'interrupted'

export function PassportPhotoPanel({ clearControls, client, person, onLocked, selfService, paused, onDirty, apply, scanDisabled, scanRevision = 0 }: PhotoPanelProps) {
  const { locale, messages } = useLocale()
  const cards = memberCardMessages[locale]
  const base = passportPhotoMessages[locale]
  const labels = selfProfileMessages[locale]
  const t = { ...base, interrupted: labels.interrupted, ...(selfService && {
    failed: labels.failed, hint: labels.photoHint, format: labels.format, invalid: labels.invalidPhoto,
  }) }
  const [status, setStatus] = useState(client.status)
  const [file, setFile] = useState<File>()
  const [unconfirmedUpload, setUnconfirmedUpload] = useState(false)
  const [scanFile, setScanFile] = useState<File>()
  const [previewedVersion, setPreviewedVersion] = useState<string>()
  const selectionRevision = useRef(scanRevision)
  // A decision to save or clear text retires only the preceding scan. The
  // photo upload, including a camera selection still being prepared, is independent.
  useLayoutEffect(() => { setScanFile(undefined) }, [scanRevision])
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem>()
  const [preview, setPreview] = useState<{ preview: Blob; lifetimeMs: number }>()
  const image = useRef<HTMLImageElement>(null)
  const request = useRef<AbortController | null>(null)
  const preparing = useRef<AbortController | null>(null)
  const [resizing, setResizing] = useState(false)
  const canSubmit = !paused && !resizing && !busy && (selfService || /^\d{6}$/.test(code))
  const expiresAt = status?.expiresAt

  // Expose metadata only. The panel retains the session-bound client and
  // checks the live version again at the instant of deletion.
  const photoBusy = !!file || resizing || busy
  const removable = expiresAt && (!unconfirmedUpload || previewedVersion === status.version) ? status.version : undefined
  const onPhotoState = clearControls?.onPhotoState
  useLayoutEffect(() => {
    onPhotoState?.({version: removable, busy: photoBusy})
  }, [onPhotoState, removable, photoBusy])
  useImperativeHandle(clearControls?.handle, () => ({
    matches: version => !!selfService && !photoBusy && canSubmit && !request.current &&
      removable === version && client.status?.version === version,
    remove: () => {
      setScanFile(undefined)
      setPreview(undefined)
      void submit('delete')
    },
  }))

  // Keep the native file input mounted across a camera handoff. The parent
  // masks this editor and drops it on session change or after 90 seconds.
  useLayoutEffect(() => { onDirty?.(!!file || resizing || busy) }, [file, resizing, busy, onDirty])
  useLayoutEffect(() => {
    const stop = () => {
      setScanFile(undefined)
      setCode('')
      setPreview(undefined)
      if (request.current) {
        request.current.abort()
        request.current = null
        setBusy(false)
        setStatus(undefined)
        setFile(undefined)
        setProblem('interrupted')
      }
    }
    if (paused) stop()
    document.addEventListener('visibilitychange', stop)
    return () => document.removeEventListener('visibilitychange', stop)
  }, [paused])
  useLayoutEffect(() => () => {
    request.current?.abort()
    preparing.current?.abort()
  }, [])
  useLayoutEffect(() => {
    if (!preview || !image.current) return
    const url = URL.createObjectURL(preview.preview)
    image.current.src = url
    const timer = setTimeout(() => setPreview(undefined), preview.lifetimeMs)
    return () => {
      clearTimeout(timer)
      URL.revokeObjectURL(url)
    }
  }, [preview])

  useLayoutEffect(() => {
    if (!status?.remainingMs) return
    let timer: ReturnType<typeof setTimeout>
    function expire() {
      const remaining = status?.remainingMs?.() ?? 0
      if (remaining > 0) {
        timer = setTimeout(expire, Math.min(2_147_483_647, remaining))
        return
      }
      preparing.current?.abort()
      setResizing(false)
      setStatus(undefined)
      setScanFile(undefined)
      setCode('')
      setPreview(undefined)
      setFile(undefined)
      if (!request.current) setProblem('changed')
    }
    expire()
    return () => clearTimeout(timer)
  }, [status])

  async function choose(next?: File) {
    if ((!selfService && document.hidden) || request.current) return
    preparing.current?.abort()
    setScanFile(undefined)
    if (selfService && next) {
      selectionRevision.current = scanRevision
      const attempt = new AbortController()
      preparing.current = attempt
      setResizing(true)
      setProblem(undefined)
      setFile(undefined)
      try {
        const ready = await preparePassportPhoto(next, attempt.signal)
        if (!attempt.signal.aborted) setFile(ready)
      } catch {
        if (!attempt.signal.aborted) setProblem('invalid')
      } finally {
        if (preparing.current === attempt) {
          preparing.current = null
          setResizing(false)
        }
      }
      return
    }
    const invalid = next && !validPhotoFile(next)
    setProblem(invalid ? 'invalid' : undefined)
    setFile(invalid ? undefined : next)
  }

  async function submit(action: PhotoAction) {
    if (document.hidden || request.current || !canSubmit) return
    const attempt = new AbortController()
    request.current = attempt
    if (selfService && action === 'upload') {
      setPreviewedVersion(undefined)
      setUnconfirmedUpload(true)
      if (selectionRevision.current === scanRevision) setScanFile(file)
    }
    setBusy(true)
    setProblem(undefined)
    setCode('')
    try {
      const result = await client.perform(action, selfService ? null : code, attempt.signal, action === 'upload' ? file : undefined)
      if (attempt.signal.aborted || document.hidden) return
      // A status check can find the previous photo even if replacement failed.
      // Only the upload response can confirm that this selection was stored.
      if (action === 'upload' || action === 'delete' || !client.status?.expiresAt) setUnconfirmedUpload(false)
      if (action === 'delete') setScanFile(undefined)
      if (result) setPreview(result)
    } catch (error) {
      if (attempt.signal.aborted) return
      if (error instanceof MemberDetailsError) {
        if (error.status === 401 || error.status === 403) return onLocked()
        if (error.code === 'expired' || error.status === 412) return setProblem('changed')
        if (error.code === 'invalid_file' || (error.status === 400 && action === 'upload')) return setProblem('invalid')
      }
      setProblem(action === 'upload' || action === 'delete' ? 'unknown' : 'failed')
    } finally {
      if (!attempt.signal.aborted) {
        setFile(undefined)
        setStatus(client.status)
        setBusy(false)
      }
      if (request.current === attempt) request.current = null
    }
  }

  // A native camera can deliver the selection before the tab becomes visible.
  // Consume it once and never retry an uncertain write on resume.
  useLayoutEffect(() => {
    if (selfService && file && status && canSubmit) void submit('upload')
  })

  return <>
    {!selfService && <h2 className="font-bold">{person} · {t.title}</h2>}
    <p className="m-0 text-sm text-[var(--color-muted)]">{t.hint}</p>
    <div className="member-photo-status-row">
      <p className="m-0 font-semibold text-sm" role="status">{selfService && file && busy ? labels.uploading : busy || resizing ? messages.profile.loading : status && (expiresAt
        ? selfService ? (unconfirmedUpload || problem ? null : labels.retained) : t.until + ' ' + new Date(expiresAt * 1000).toLocaleString(locale)
        : t.empty)}</p>
      {selfService && status && !!expiresAt && !unconfirmedUpload && !problem && !busy && !resizing && <p className="m-0 text-xs text-[var(--color-muted)]">{labels.retentionPolicy}</p>}
    </div>
    {unconfirmedUpload && expiresAt && !busy && <p role="alert" className="member-callout member-callout--warning m-0">{labels.unverifiedPhoto}</p>}
    {problem && <p role="alert" className="member-callout member-callout--danger m-0">{t[problem]}</p>}
    {status && <>
      {apply && <p className="text-sm text-[var(--color-muted)]">{scanCopy[locale][0]}</p>}
      <FileUploadField label={t.select} description={t.format} accept={selfService ? "image/*" : "image/jpeg,image/png"}
        items={file && !selfService ? [{ id: 'photo', name: t.selected, size: file.size, type: file.type }] : []}
        maxFiles={1} isDisabled={busy || resizing} removeLabel={() => t.discard}
        labels={{ add: t.select, drop: t.drop, selectedFiles: t.selected, tooManyFiles: t.format,
          totalSizeExceeded: t.format, filesAdded: () => t.selected, fileRemoved: () => t.discarded }}
        onFilesAdded={files => void choose(files[0])} onRemove={() => void choose()} />
    </>}
    {apply && scanFile && !paused && <PassportScan file={scanFile} apply={apply} disabled={!!scanDisabled}/>}
    {!paused && (!selfService || !status || !!expiresAt || !!file) && <>
      {!selfService && <TextField value={code} onChange={setCode} isDisabled={busy}>
        <Label>{sectionMessages[locale].code}</Label>
        <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} />
      </TextField>}
      {!status && <Button isDisabled={!canSubmit} onPress={() => void submit('status')}>{t.check}</Button>}
      {!selfService && file && !expiresAt && <Button isDisabled={!canSubmit} onPress={() => void submit('upload')}>{t.upload}</Button>}
      {expiresAt && !(selfService && file) && <>
        {!file && <Button isDisabled={!canSubmit} onPress={() => void submit('preview')}>{selfService ? cards.preview : t.preview}</Button>}
        {!selfService && <AlertDialog closeLabel={messages.security.cancel} title={file ? t.replace : t.remove} description={person + ' · ' + (file ? t.replaceHint : t.removeHint)}
          confirmLabel={file ? t.replace : t.remove} cancelLabel={messages.security.cancel}
          trigger={<Button variant={file ? 'primary' : 'secondary'} isDisabled={!canSubmit}>{file ? t.replace : t.remove}</Button>}
          onConfirm={() => submit(file ? 'upload' : 'delete')} />}
      </>}
      {preview && <Dialog isOpen title={t.preview} closeLabel={t.close} onOpenChange={open => { if (!open) setPreview(undefined) }}>
        <div data-sentry-block data-sentry-mask className="grid gap-3">
          <img ref={image} className="max-h-[60dvh] w-full object-contain" draggable={false}
            alt={t.title} onLoad={() => setPreviewedVersion(status?.version)} onError={() => { setPreview(undefined); setProblem('failed') }} />
        </div>
      </Dialog>}
    </>}
  </>
}
