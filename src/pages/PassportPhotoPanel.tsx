import { AlertDialog, Button, Dialog, FileUploadField, Input, Label, TextField } from '@hallelujahhomechurch/ui'
import { useLayoutEffect, useRef, useState } from 'react'
import { useLocale } from '../i18n/locale-context'
import { passportPhotoMessages } from '../i18n/passport-photo'
import { sectionMessages } from '../i18n/sections'
import { MemberDetailsError, validPhotoFile, type PassportPhotoClient, type PhotoAction } from '../lib/member-details'

type PhotoPanelProps = { client: PassportPhotoClient; person: string; onLocked: () => void }
type Problem = 'failed' | 'changed' | 'invalid' | 'unknown'

export function PassportPhotoPanel({ client, person, onLocked }: PhotoPanelProps) {
  const { locale, messages } = useLocale()
  const t = passportPhotoMessages[locale]
  const [status, setStatus] = useState(client.status)
  const [file, setFile] = useState<File>()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem>()
  const [preview, setPreview] = useState<{ preview: Blob; lifetimeMs: number }>()
  const image = useRef<HTMLImageElement>(null)
  const request = useRef<AbortController | null>(null)
  const camera = useRef<HTMLInputElement>(null)
  const canSubmit = !busy && /^\d{6}$/.test(code)
  const expiresAt = status?.expiresAt

  // The parent unmounts this panel while masked. No file, code, object URL
  // or pending operation survives an interruption, even within the same session.
  useLayoutEffect(() => {
    const stop = () => request.current?.abort()
    document.addEventListener('visibilitychange', stop)
    return () => {
      document.removeEventListener('visibilitychange', stop)
      stop()
    }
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

  function choose(next?: File) {
    if (document.hidden || request.current) return
    const invalid = next && !validPhotoFile(next)
    setProblem(invalid ? 'invalid' : undefined)
    setFile(invalid ? undefined : next)
  }

  async function submit(action: PhotoAction) {
    if (document.hidden || request.current || !canSubmit) return
    const attempt = new AbortController()
    request.current = attempt
    setBusy(true)
    setProblem(undefined)
    setCode('')
    try {
      const result = await client.perform(action, code, attempt.signal, action === 'upload' ? file : undefined)
      if (attempt.signal.aborted || document.hidden) return
      if (result) setPreview(result)
    } catch (error) {
      if (attempt.signal.aborted) return
      if (error instanceof MemberDetailsError) {
        if (error.status === 401 || error.status === 403) return onLocked()
        if (error.status === 412) return setProblem('changed')
        if (error.code === 'invalid_file' || (error.status === 400 && action === 'upload')) return setProblem('invalid')
      }
      setProblem(action === 'upload' || action === 'delete' ? 'unknown' : 'failed')
    } finally {
      if (!attempt.signal.aborted) {
        setFile(undefined)
        setStatus(client.status)
        setBusy(false)
      }
      request.current = null
    }
  }

  return <>
    <h2 className="font-bold">{person} · {t.title}</h2>
    <p>{t.hint}</p>
    <p className="font-semibold" role="status">{busy ? messages.profile.loading : status && (expiresAt
      ? t.until + ' ' + new Date(expiresAt * 1000).toLocaleString(locale)
      : t.empty)}</p>
    {problem && <p role="alert">{t[problem]}</p>}
    {status && <>
      <FileUploadField label={t.select} description={t.format} accept="image/jpeg,image/png"
        items={file ? [{ id: 'photo', name: t.selected, size: file.size, type: file.type }] : []}
        maxFiles={1} isDisabled={busy} removeLabel={() => t.discard}
        labels={{ add: t.select, drop: t.drop, selectedFiles: t.selected, tooManyFiles: t.format,
          totalSizeExceeded: t.format, filesAdded: () => t.selected, fileRemoved: () => t.discarded }}
        onFilesAdded={files => choose(files[0])} onRemove={() => choose()} />
      {!file && <>
        <input ref={camera} type="file" hidden accept="image/jpeg,image/png" capture="environment"
          onChange={event => {
            choose(event.currentTarget.files?.[0])
            event.currentTarget.value = ''
          }} />
        <Button variant="secondary" isDisabled={busy} onPress={() => camera.current?.click()}>{t.camera}</Button>
      </>}
    </>}
    <TextField value={code} onChange={setCode} isDisabled={busy}>
      <Label>{sectionMessages[locale].code}</Label>
      <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} />
    </TextField>
    {!status && <Button isDisabled={!canSubmit} onPress={() => void submit('status')}>{t.check}</Button>}
    {file && !expiresAt && <Button isDisabled={!canSubmit} onPress={() => void submit('upload')}>{t.upload}</Button>}
    {expiresAt && <>
      {!file && <Button isDisabled={!canSubmit} onPress={() => void submit('preview')}>{t.preview}</Button>}
      <AlertDialog closeLabel={messages.security.cancel} title={file ? t.replace : t.remove} description={person + ' · ' + (file ? t.replaceHint : t.removeHint)}
        confirmLabel={file ? t.replace : t.remove} cancelLabel={messages.security.cancel}
        trigger={<Button variant={file ? 'primary' : 'secondary'} isDisabled={!canSubmit}>{file ? t.replace : t.remove}</Button>}
        onConfirm={() => submit(file ? 'upload' : 'delete')} />
    </>}
    {preview && <Dialog isOpen title={t.preview} closeLabel={t.close} onOpenChange={open => { if (!open) setPreview(undefined) }}>
      <div data-sentry-block data-sentry-mask className="grid gap-3">
        <img ref={image} className="max-h-[60dvh] w-full object-contain" draggable={false}
          alt={t.title} onError={() => { setPreview(undefined); setProblem('failed') }} />
      </div>
    </Dialog>}
  </>
}
