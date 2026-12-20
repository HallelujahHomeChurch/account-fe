import { FamilyDiscoveryRow } from '../components/FamilyDiscoveryRow'
import { ChevronRight } from 'lucide-react'
import { FamilyLinkEntry } from '../components/FamilyLinkEntry'
import { markProfileSaved } from '../lib/analytics-events'
import { Button, Card, FieldError, Form, Input, Label, Modal, Skeleton, TextField, useToast } from '@hallelujahhomechurch/ui'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { sectionMessages } from '../i18n/sections'
import { memberSaveMessages } from '../i18n/member-save'
import { memberDetailsMessages } from '../i18n/member-details'

import { memberDeadline } from '../lib/member-deadline'
import { useProfileUpdate } from '../lib/profile-update'
import { useAuth } from '../auth/auth-context'
import { ProfileAvatarEditor } from '../components/ProfileAvatarEditor'
import { LanguageSelector } from '../components/LanguageSelector'
import { NewsletterPreferenceRow } from '../components/NewsletterPreferenceRow'
import { ThemeSelector } from '../components/ThemeSelector'
import { useLocale } from '../i18n/locale-context'
import type { AuthCapabilities } from '../lib/api'
import { authErrorMessage } from '../auth/auth-form'
import { displayAccountName } from '../lib/account-display'

const savedRefreshFailed = {
  'zh-Hant': '已儲存，但無法載入最新資料。請重新載入。',
  'zh-Hans': '已保存，但无法加载最新资料。请重新加载。',
  en: 'Saved, but the latest profile could not be loaded. Please reload.',
  ja: '保存しましたが、最新の情報を読み込めませんでした。再読み込みしてください。',
  ko: '저장했지만 최신 정보를 불러오지 못했습니다. 다시 불러오세요.',
}

export function ProfilePage({ capabilities, familyPending = 0, familyPath, familyEnabled = false, memberDetailsAvailable = false, sectionsAvailable = false }: { capabilities: AuthCapabilities | null; familyPending?: number; familyPath?: string; familyEnabled?: boolean; memberDetailsAvailable?: boolean; sectionsAvailable?: boolean }) {
  const auth = useAuth()
  const navigate = useNavigate()
  const nicknameEnabled = capabilities?.nicknameWriteEnabled === true
  const { locale, messages: t } = useLocale()
  const memberLabel = sectionsAvailable ? sectionMessages[locale].title : memberDetailsMessages[locale].title
  const [isNameDialogOpen, setNameDialogOpen] = useState(false)
  const [nameDialogError, setNameDialogError] = useState('')
  const toast = useToast()
  const savedToast = useRef<number | undefined>(undefined)
  const nameRequest = useRef<AbortController | null>(null)
  const [nameBusy, setNameBusy] = useState(false)
  const [reloadOnly, setReloadOnly] = useState<'saved' | 'uncertain'>()
  const [error, setError] = useState('')
  const profile = auth.profile
  useProfileUpdate(!!profile && !auth.isBootstrapping && !isNameDialogOpen)

  useEffect(() => {
    if (!profile && auth.accessToken && !auth.isBootstrapping) {
      auth.refreshProfile().catch(() => setError(t.profile.loadFailed))
    }
  }, [auth, profile, t.profile.loadFailed])

  useLayoutEffect(() => {
    setNameDialogOpen(false)
    setNameDialogError('')
    setNameBusy(false)
    setReloadOnly(undefined)
    return () => {
      nameRequest.current?.abort()
      nameRequest.current = null
      if (savedToast.current !== undefined) toast.dismiss(savedToast.current)
      savedToast.current = undefined
    }
  }, [profile?.id, toast])

  function changeNameDialog(open: boolean) {
    if (nameRequest.current) return
    if (open && savedToast.current !== undefined) {
      toast.dismiss(savedToast.current)
      savedToast.current = undefined
    }
    setNameDialogError('')
    setNameDialogOpen(open)
  }

  async function submitName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (nameRequest.current || !profile || !auth.api.updateProfile) return
    const request = new AbortController()
    nameRequest.current = request
    setNameBusy(true)
    setError('')
    setNameDialogError('')

    try {
      if (!reloadOnly) {
        const form = new FormData(event.currentTarget)
        const body = nicknameEnabled
          ? { nickname: String(form.get('nickname') ?? '') }
          : { first_name: String(form.get('first_name') ?? ''), last_name: String(form.get('last_name') ?? '') }
        await memberDeadline(request.signal, signal => auth.api.updateProfile!(body, signal),
          () => new DOMException('Profile write timed out', 'TimeoutError'))
        if (nameRequest.current !== request) return
        markProfileSaved()
      }

      // A failed read after an acknowledged write must never repeat the write.
      const latest = await memberDeadline(request.signal, auth.refreshProfile).catch(() => null)
      if (nameRequest.current !== request) return
      if (!latest || latest.id !== profile.id) {
        setReloadOnly(reloadOnly ?? 'saved')
        return
      }
      setReloadOnly(undefined)
      setNameDialogOpen(false)
      if (reloadOnly === 'uncertain') return
      savedToast.current = toast.add({ tone: 'success', message: memberSaveMessages[locale].saved })
    } catch (caught) {
      if (nameRequest.current !== request) return
      // Losing the response or failing to parse it cannot establish that a write failed.
      if (caught instanceof TypeError || caught instanceof SyntaxError ||
          (caught instanceof DOMException && (caught.name === 'TimeoutError' || caught.name === 'AbortError'))) {
        setReloadOnly('uncertain')
        return
      }
      setNameDialogError(authErrorMessage(caught, t.profile.updateFailed, { ACC_PROFILE_NAME_CLIENT_UPDATE_REQUIRED: t.nickname.clientUpdate, ACC_PROFILE_NAME_WRITES_PAUSED: t.nickname.paused }))
    } finally {
      if (nameRequest.current === request) {
        nameRequest.current = null
        setNameBusy(false)
      }
    }
  }

  if (auth.isBootstrapping || !profile) return <Skeleton className="account-page-skeleton" label={t.profile.loading} />

  const name = displayAccountName(profile, t.profile.fallbackName)

  return (
    <section className="account-document">
      <div className="page-heading">
        <h1>{t.nav.personalInfo}</h1>
      </div>

      {error ? <p className="form-error" role="alert">{error}</p> : null}

      <Card className="panel-card settings-card profile-settings">
        <Card.Header>
          <Card.Title>{t.profile.personalDetails}</Card.Title>
        </Card.Header>
        <Card.Content className="settings-list">
          <div id="avatar" tabIndex={-1} aria-describedby="avatar-label" className="settings-row profile-avatar-row">
            <div className="settings-row-copy">
              <span id="avatar-label" className="settings-row-label">{t.profile.avatar}</span>
              <ProfileAvatarEditor profile={profile} />
            </div>
          </div>
          <div id="nickname" tabIndex={-1} aria-describedby="nickname-label" className="settings-row">
            <div className="settings-row-copy">
              <span id="nickname-label" className="settings-row-label">{t.nickname.label}</span>
              <strong>{name}</strong>
            </div>
            <Button variant="secondary" isDisabled={!capabilities} onPress={() => changeNameDialog(true)}>
              {nicknameEnabled ? t.nickname.edit : t.profile.editName}
            </Button>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <span className="settings-row-label">{t.profile.email}</span>
              <strong>{profile.email}</strong>
            </div>
            <span className="status-pill">
              {profile.is_email_verified ? t.profile.emailVerified : t.profile.emailNotVerified}
            </span>
          </div>
          <div id="language" tabIndex={-1} aria-describedby="language-label" className="settings-row">
            <div className="settings-row-copy">
              <span id="language-label" className="settings-row-label">{t.profile.language}</span>
            </div>
            <LanguageSelector />
          </div>
          <div id="appearance" tabIndex={-1} aria-describedby="appearance-label" className="settings-row">
            <div className="settings-row-copy">
              <span id="appearance-label" className="settings-row-label">{t.profile.appearance}</span>
            </div>
            <ThemeSelector />
          </div>
          {memberDetailsAvailable || sectionsAvailable ? (
            <div className="settings-row">
              <Button variant="ghost" className="w-full justify-between! px-0!" onPress={() => navigate(sectionsAvailable ? '/profile/sections' : '/profile/member-details')}>
                {memberLabel}<ChevronRight size={18} aria-hidden />
              </Button>
            </div>
          ) : null}
          {familyEnabled && <div className="settings-row"><FamilyLinkEntry pending={familyPending > 0} to={familyPath} /></div>}
          {familyEnabled && auth.api.family && <FamilyDiscoveryRow key={'search-'+profile.id} client={auth.api.family} />}
          <NewsletterPreferenceRow key={profile.id} />
        </Card.Content>
      </Card>

      <Modal isOpen={isNameDialogOpen} onOpenChange={changeNameDialog}>
        <Modal.Backdrop>
          <Modal.Container placement="center">
            <Modal.Dialog>
              <Modal.Header>
                <Modal.Heading>{nicknameEnabled ? t.nickname.edit : t.profile.editName}</Modal.Heading>
              </Modal.Header>
              <Form key={`${profile.id}-${nicknameEnabled}`} onSubmit={submitName} aria-busy={nameBusy}>
                <Modal.Body>
                  {nameDialogError ? <p className="form-error" role="alert">{nameDialogError}</p> : null}
                  {reloadOnly ? <p className="form-error" role="alert">
                    {reloadOnly === 'uncertain' ? memberDetailsMessages[locale].uncertain : savedRefreshFailed[locale]}
                  </p> : nicknameEnabled ? (
                    <TextField isReadOnly={nameBusy} isRequired defaultValue={profile.nickname ?? ''} name="nickname">
                      <Label>{t.nickname.label}</Label>
                      <Input autoComplete="nickname" />
                      <p>{t.nickname.hint}</p>
                      <FieldError />
                    </TextField>
                  ) : (<><TextField isReadOnly={nameBusy} defaultValue={profile.first_name ?? ''} name="first_name">
                    <Label>{t.profile.firstName}</Label>
                    <Input autoComplete="given-name" />
                  </TextField>
                  <TextField isReadOnly={nameBusy} defaultValue={profile.last_name ?? ''} name="last_name">
                    <Label>{t.profile.lastName}</Label>
                    <Input autoComplete="family-name" />
                  </TextField></>)}
                </Modal.Body>
                <Modal.Footer>
                  <Button variant="ghost" isDisabled={nameBusy} onPress={() => changeNameDialog(false)}>
                    {reloadOnly ? t.lineBinding.close : t.profile.cancel}
                  </Button>
                  <Button type="submit" isDisabled={nameBusy}>
                    {reloadOnly ? memberDetailsMessages[locale].retry : nameBusy ? memberSaveMessages[locale].saving : t.profile.saveChanges}
                  </Button>
                </Modal.Footer>
              </Form>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </section>
  )
}
