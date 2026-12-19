import { FamilyDiscoveryRow } from '../components/FamilyDiscoveryRow'
import { ChevronRight } from 'lucide-react'
import { FamilyLinkEntry } from '../components/FamilyLinkEntry'
import { markProfileSaved } from '../lib/analytics-events'
import { Button, Card, FieldError, Form, Input, Label, Modal, Skeleton, TextField } from '@hallelujahhomechurch/ui'
import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { sectionMessages } from '../i18n/sections'
import { memberDetailsMessages } from '../i18n/member-details'

import { useProfileUpdate } from '../lib/profile-update'
import { useAuth } from '../auth/auth-context'
import { ProfileAvatarEditor } from '../components/ProfileAvatarEditor'
import { LanguageSelector } from '../components/LanguageSelector'
import { NewsletterPreferenceRow } from '../components/NewsletterPreferenceRow'
import { ThemeSelector } from '../components/ThemeSelector'
import { useLocale } from '../i18n/locale-context'
import { useAuthCapabilitiesState } from '../auth/use-auth-capabilities'
import { authErrorMessage } from '../auth/auth-form'
import { displayAccountName } from '../lib/account-display'

export function ProfilePage({ familyPending = 0, familyPath, familyEnabled = false, memberDetailsAvailable = false, sectionsAvailable = false }: { familyPending?: number; familyPath?: string; familyEnabled?: boolean; memberDetailsAvailable?: boolean; sectionsAvailable?: boolean }) {
  const auth = useAuth()
  const navigate = useNavigate()
  const { capabilities, error: capabilityError, retry: retryCapabilities } = useAuthCapabilitiesState()
  const nicknameEnabled = capabilities?.nicknameWriteEnabled === true
  const { locale, messages: t } = useLocale()
  const memberLabel = sectionsAvailable ? sectionMessages[locale].title : memberDetailsMessages[locale].title
  const [isNameDialogOpen, setNameDialogOpen] = useState(false)
  const [nameDialogError, setNameDialogError] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const profile = auth.profile
  useProfileUpdate(!!profile && !auth.isBootstrapping && !isNameDialogOpen)

  useEffect(() => {
    if (!profile && auth.accessToken && !auth.isBootstrapping) {
      auth.refreshProfile().catch(() => setError(t.profile.loadFailed))
    }
  }, [auth, profile, t.profile.loadFailed])

  async function submitName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!auth.api.updateProfile || !profile) return

    const form = new FormData(event.currentTarget)
    setError('')
    setMessage('')
    setNameDialogError('')

    try {
      await auth.api.updateProfile({
        ...(nicknameEnabled ? { nickname: String(form.get('nickname') ?? '') } : { first_name: String(form.get('first_name') ?? ''), last_name: String(form.get('last_name') ?? '') }),
      })
      markProfileSaved()
      await auth.refreshProfile()
      setMessage(t.profile.updated)
      setNameDialogOpen(false)
    } catch (caught) {
      setNameDialogError(authErrorMessage(caught, t.profile.updateFailed, { ACC_PROFILE_NAME_CLIENT_UPDATE_REQUIRED: t.nickname.clientUpdate, ACC_PROFILE_NAME_WRITES_PAUSED: t.nickname.paused }))
    }
  }

  if (auth.isBootstrapping || !profile) return <Skeleton className="account-page-skeleton" label={t.profile.loading} />

  const name = displayAccountName(profile, t.profile.fallbackName)

  return (
    <section className="account-document">
      <div className="page-heading">
        <h1>{t.nav.personalInfo}</h1>
      </div>

      {message ? <p className="form-notice" role="status">{message}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {capabilityError ? <div role="alert"><p>{t.profile.updateFailed}</p><Button onPress={retryCapabilities}>{t.legalAcceptance.retry}</Button></div> : null}

      <Card className="panel-card settings-card">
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
            <Button variant="secondary" isDisabled={!capabilities} onPress={() => setNameDialogOpen(true)}>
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

      <Modal
        isOpen={isNameDialogOpen}
        onOpenChange={(open) => {
          setNameDialogOpen(open)
          if (!open) setNameDialogError('')
        }}
      >
        <Modal.Backdrop>
          <Modal.Container placement="center">
            <Modal.Dialog>
              <Modal.Header>
                <Modal.Heading>{nicknameEnabled ? t.nickname.edit : t.profile.editName}</Modal.Heading>
              </Modal.Header>
              <Form key={`${profile.id}-${nicknameEnabled}`} onSubmit={submitName}>
                <Modal.Body>
                  {nameDialogError ? <p className="form-error" role="alert">{nameDialogError}</p> : null}
                  {nicknameEnabled ? (
                    <TextField isRequired defaultValue={profile.nickname ?? ''} name="nickname">
                      <Label>{t.nickname.label}</Label>
                      <Input autoComplete="nickname" />
                      <p>{t.nickname.hint}</p>
                      <FieldError />
                    </TextField>
                  ) : (<><TextField defaultValue={profile.first_name ?? ''} name="first_name">
                    <Label>{t.profile.firstName}</Label>
                    <Input autoComplete="given-name" />
                  </TextField>
                  <TextField defaultValue={profile.last_name ?? ''} name="last_name">
                    <Label>{t.profile.lastName}</Label>
                    <Input autoComplete="family-name" />
                  </TextField></>)}
                </Modal.Body>
                <Modal.Footer>
                  <Button variant="ghost" onPress={() => setNameDialogOpen(false)}>
                    {t.profile.cancel}
                  </Button>
                  <Button type="submit">{t.profile.saveChanges}</Button>
                </Modal.Footer>
              </Form>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </section>
  )
}
